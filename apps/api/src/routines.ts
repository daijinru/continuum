import { redact } from "../../../packages/agent-core/src/index.ts";
import { routineInput } from "../../../packages/contracts/src/routines.ts";
import { now, uid, Problem, type Row, type Store } from "./db.ts";
import type { Service } from "./service.ts";
import { say } from "./language.ts";
import { directReply, messageBot } from "./bots.ts";
import { botFolders } from "./bot-folders.ts";

const stale = () =>
  new Problem(
    say("Review this routine and its permissions before running it."),
    409,
  );

// Compare wall-clock minutes against candidate UTC offsets on both sides of a transition.
// Skip nonexistent minutes and take the first occurrence of a repeated minute.
export function nextRoutine(
  zone: string,
  weekday: number,
  clock: string,
  from: Date,
) {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    throw new Problem(say("Use a valid time zone such as Asia/Shanghai."));
  }
  const wall = (ms: number) => {
    const p = Object.fromEntries(
      formatter.formatToParts(ms).map((i) => [i.type, i.value]),
    );
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  };
  const day = 86400000;
  const start = Math.floor(wall(+from) / day) * day;
  const [h, m] = clock.split(":").map(Number);
  for (let i = 0; i <= 15; i++) {
    const target = start + i * day + (h * 60 + m) * 60000;
    if (weekday >= 0 && new Date(target).getUTCDay() !== weekday) continue;
    const candidates = [target - day, target, target + day]
      .map((ms) => target - (wall(ms) - ms))
      .filter((ms) => wall(ms) === target);
    if (candidates.length && Math.min(...candidates) > +from)
      return new Date(Math.min(...candidates)).toISOString();
  }
  throw stale();
}

function owner(db: Store, thread: string) {
  return db.must(
    "SELECT bot_id FROM bot_conversations WHERE id=? AND state='active'",
    thread,
  ).bot_id;
}
export function listRoutines(db: Store, thread: string) {
  owner(db, thread);
  return db
    .all(
      "SELECT *,next_at nextAt FROM bot_routines WHERE thread=? ORDER BY rowid DESC",
      thread,
    )
    .map((row) => ({
      ...row,
      paused: !!row.paused,
      changesOnly: !!row.changes_only,
      history: db
        .all(
          `SELECT h.*,r.id run FROM routine_runs h LEFT JOIN user_messages u ON u.id=h.message
    LEFT JOIN agent_runs r ON r.goal_id=u.goal_id AND r.key=u.id
    WHERE h.routine=? ORDER BY h.rowid DESC LIMIT 15`,
          row.id,
        )
        .map((h) => ({ ...h, changesOnly: !!h.changes_only })),
    }));
}
export function changeRoutine(s: Service, thread: string, body: unknown) {
  const { db } = s,
    input = routineInput.parse(body);
  const bot = owner(db, thread);
  const row = db.one(
    "SELECT * FROM bot_routines WHERE id=? AND thread=?",
    input.id,
    thread,
  );
  if ((row?.revision ?? 0) !== input.revision) throw stale();
  if (input.action === "test") {
    const existing = db.one(
      "SELECT routine FROM routine_runs WHERE message=?",
      input.key,
    );
    if (existing?.routine === input.id) return input.id;
    if (
      existing ||
      row!.paused ||
      db.one("SELECT 1 FROM user_messages WHERE id=?", input.key)
    )
      throw stale();
    if (active(db, input.id))
      throw new Problem(say("This routine is already running."), 409);
    enqueue(s, row!, input.key, "test", now());
    return input.id;
  }
  if (input.action === "pause") {
    db.run(
      "UPDATE bot_routines SET paused=1,revision=revision+1 WHERE id=?",
      input.id,
    );
    return input.id;
  }
  for (const f of botFolders(db, bot)) db.allowed(f.id);
  const spec = input.action === "save" ? input : row!;
  const next = nextRoutine(spec.zone, spec.weekday, spec.clock, new Date());
  if (input.action === "resume") {
    db.run(
      "UPDATE bot_routines SET paused=0,next_at=?,revision=revision+1 WHERE id=?",
      next,
      input.id,
    );
  } else {
    if (!row && db.one("SELECT 1 FROM bot_routines WHERE id=?", input.id))
      throw stale();
    db.run(
      `INSERT INTO bot_routines(id,thread,instruction,weekday,clock,zone,destination,changes_only,next_at)
     VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET instruction=excluded.instruction,weekday=excluded.weekday,
     clock=excluded.clock,zone=excluded.zone,destination=excluded.destination,changes_only=excluded.changes_only,
     next_at=excluded.next_at,revision=revision+1`,
      input.id,
      thread,
      redact(input.instruction),
      input.weekday,
      input.clock,
      input.zone,
      input.destination,
      Number(input.changesOnly),
      next,
    );
  }
  return input.id;
}

function active(db: Store, id: string) {
  return db.one(
    "SELECT 1 FROM routine_runs WHERE routine=? AND outcome='pending'",
    id,
  );
}
function enqueue(
  s: Service,
  row: Row,
  key: string,
  source: "test" | "schedule",
  at: string,
) {
  const { db } = s;
  const slot = source === "test" ? key : row.next_at;
  const next =
    source === "test"
      ? row.next_at
      : nextRoutine(row.zone, row.weekday, row.clock, new Date(at));
  const record = (failed: boolean) => {
    db.run(
      `INSERT INTO routine_runs(message,routine,slot,source,zone,destination,changes_only,created,outcome,summary)
   VALUES(?,?,?,?,?,?,?,?,?,?)`,
      key,
      row.id,
      slot,
      source,
      row.zone,
      row.destination,
      row.changes_only,
      at,
      failed ? "failed" : "pending",
      failed
        ? say("Review this routine and its permissions before running it.")
        : null,
    );
    db.run(
      "UPDATE bot_routines SET next_at=?,paused=? WHERE id=?",
      next,
      Number(failed),
      row.id,
    );
  };
  try {
    // Claim the slot and advance the clock inside the same transaction as the queue entry.
    messageBot(
      s,
      owner(db, row.thread),
      { key, text: row.instruction, conversationId: row.thread },
      () => record(false),
    );
  } catch (e) {
    if (!(e instanceof Problem)) throw e;
    db.tx(() => record(true));
  }
}

export function settleRoutines(db: Store, at: string) {
  const done =
    db.all(`SELECT h.*,r.status,r.id run,u.status delivery,p.thread,${directReply} reply
   FROM routine_runs h JOIN bot_routines p ON p.id=h.routine JOIN user_messages u ON u.id=h.message
   LEFT JOIN agent_runs r ON r.key=u.id AND r.goal_id=u.goal_id
   WHERE h.outcome='pending' AND (r.finished IS NOT NULL OR u.status IN ('failed','withdrawn'))`);
  for (const row of done)
    db.tx(() => {
      const failed = row.status !== "succeeded" || !row.reply?.trim();
      const summary =
        row.reply?.trim() || say("Routine failed or returned no final result.");
      const quiet = !failed && row.changes_only && summary === "NO_CHANGE";
      const publish = !quiet && row.destination === "topic";
      db.run(
        "UPDATE routine_runs SET outcome=?,summary=? WHERE message=?",
        row.delivery === "withdrawn"
          ? "cancelled"
          : failed
            ? "failed"
            : quiet
              ? "quiet"
              : publish
                ? "delivered"
                : "recorded",
        summary.slice(0, 2000),
        row.message,
      );
      if (!publish || row.delivery === "withdrawn") return;
      if (!row.reply)
        db.run(
          "INSERT OR IGNORE INTO bot_folder_errors VALUES(?,?)",
          row.message,
          summary,
        );
      db.run(
        `INSERT INTO bot_chat_rows(message_id,chat_id,version)
    VALUES(?,?,(SELECT coalesce(max(version),0)+1 FROM bot_chat_rows))`,
        row.message,
        row.thread,
      );
      db.run(
        "UPDATE bot_conversations SET updated=? WHERE id=?",
        at,
        row.thread,
      );
      db.run(
        "INSERT OR IGNORE INTO unread_replies(direct) VALUES(?)",
        row.message,
      );
    });
}

export function processRoutines(s: Service, at: string) {
  const { db } = s;
  settleRoutines(db, at);
  for (const row of db.all(
    `SELECT * FROM bot_routines p WHERE paused=0 AND next_at<=?
   AND NOT EXISTS(SELECT 1 FROM routine_runs WHERE routine=p.id AND outcome='pending')
   ORDER BY next_at LIMIT 10`,
    at,
  ))
    enqueue(s, row, uid(), "schedule", at);
}
