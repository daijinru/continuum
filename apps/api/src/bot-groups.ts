import { redact } from "../../../packages/agent-core/src/index.ts";
import { z } from "zod";
import { groupInput } from "../../../packages/contracts/src/groups.ts";
import { now, uid, Problem, type Store } from "./db.ts";
import { acceptTeam, queuePlan } from "./bot-tasks.ts";
import { mentionedBot, routingBots } from "./bots.ts";
import { assessGroupHelp, type Interpret, type Intent } from "./main-model.ts";
import { contextualChoice, volunteers, voluntary } from "./participation.ts";
import { briefText, groupHistory } from "./task-briefs.ts";
import { execMeter } from "./usage.ts";
import { say } from "./language.ts";
import type { Service } from "./service.ts";

const stale = () =>
  new Problem(say("The group changed. Refresh before sending again."), 409);
const unavailable = () =>
  new Problem(
    say(
      "Choose a current group member. Only opted-in members can be assigned automatically.",
    ),
  );
export function groups(db: Store, id?: string) {
  return db
    .all(
      `SELECT id,name,revision,updated recentAt,
   (SELECT json_group_array(bot_id) FROM bot_group_members WHERE group_id=g.id) members,
   (SELECT title FROM bot_group_threads WHERE group_id=g.id ORDER BY updated DESC,rowid DESC LIMIT 1) recentTitle
   FROM bot_groups g WHERE ? IS NULL OR id=? ORDER BY updated DESC`,
      id ?? null,
      id ?? null,
    )
    .map((g) => ({ ...g, members: JSON.parse(g.members) as string[] }));
}
export function groupDetail(db: Store, id: string) {
  db.must("SELECT id FROM bot_groups WHERE id=?", id);
  return {
    ...groups(db, id)[0],
    threads: db.all(
      "SELECT id,title FROM bot_group_threads WHERE group_id=? ORDER BY updated DESC,rowid DESC",
      id,
    ),
  };
}
export function newThread(db: Store, id: string) {
  db.must("SELECT id FROM bot_groups WHERE id=?", id);
  const thread = uid(),
    at = now();
  db.run("INSERT INTO bot_group_threads VALUES(?,?,?,?)", thread, id, "", at);
  db.run("UPDATE bot_groups SET updated=? WHERE id=?", at, id);
  return thread;
}
export function saveGroup(db: Store, body: unknown, id?: string) {
  const key = id ?? uid(),
    { name, members, revision } = groupInput
      .extend({ revision: id ? z.number().int() : z.undefined() })
      .parse(body);
  for (const member of members)
    if (!db.one("SELECT 1 FROM custom_bots WHERE id=?", member))
      throw unavailable();
  if (id) {
    if (revision === undefined) throw stale();
    if (
      !db.run(
        "UPDATE bot_groups SET name=?,revision=revision+1,updated=? WHERE id=? AND revision=?",
        name,
        now(),
        id,
        revision,
      ).changes
    )
      throw stale();
    db.run("DELETE FROM bot_group_members WHERE group_id=?", id);
  } else {
    db.run("INSERT INTO bot_groups VALUES(?,?,1,?)", key, name, now());
    newThread(db, key);
  }
  for (const member of members)
    db.run("INSERT INTO bot_group_members VALUES(?,?)", key, member);
  return key;
}

const cursor = z.coerce.number().int().nonnegative().optional();
export function groupPage(db: Store, thread: string, query: unknown) {
  db.must("SELECT id FROM bot_group_threads WHERE id=?", thread);
  const { before, since } = z
    .object({ before: cursor, since: cursor })
    .parse(query);
  const latest = db.must(
    "SELECT coalesce(max(version),0) v FROM bot_group_turns WHERE thread_id=?",
    thread,
  ).v;
  // Deliver receipts for earlier turns even if a newer request finished first.
  const rows = db.all(
    `SELECT t.version,t.id,t.seq,t.created,t.content,t.root,(SELECT reason FROM group_decisions WHERE turn=t.id) reason,coalesce(t.answer,r.body) reply,
 pending.id unreadId,pending.manual manualUnread,
 coalesce(r.kind,CASE WHEN t.root IS NULL THEN 'result' WHEN g.state!='active' THEN g.state ELSE 'running' END) status
 FROM bot_group_turns t LEFT JOIN bot_group_receipts r ON r.origin='plan:'||t.root
 LEFT JOIN goals g ON g.id=t.root
 LEFT JOIN unread_replies pending ON pending.group_turn=t.id
 WHERE thread_id=? AND t.seq<? AND t.version>? ORDER BY ${since === undefined ? "t.seq DESC" : "t.version ASC"} LIMIT 41`,
    thread,
    before ?? Number.MAX_SAFE_INTEGER,
    since ?? 0,
  );
  const more = rows.length > 40;
  const messages = rows.slice(0, 40).map((row) => ({
    ...row,
    manualUnread: !!row.manualUnread,
    steps: row.root
      ? db.all(
          `
 SELECT p.name,coalesce(r.status,u.status,'waiting') status,r.id run FROM team_dispatch t
 JOIN bot_profiles p ON p.goal_id=t.goal_id LEFT JOIN user_messages u ON u.id=t.dispatch_key
 LEFT JOIN agent_runs r ON r.goal_id=t.goal_id AND r.key=t.dispatch_key
 WHERE root=? ORDER BY position`,
          row.root,
        )
      : [],
  }));
  if (since === undefined) messages.reverse();
  return {
    messages,
    more,
    version: more && since !== undefined ? rows[39].version : latest,
  };
}

const send = z
  .object({
    key: z.string().uuid(),
    text: z.string().trim().min(1).max(4000),
    revision: z.number().int(),
  })
  .strict();
// Share a pending assessment for duplicate HTTP deliveries. The persisted turn
// below remains the idempotency check across restarts and separate connections.
const pending = new WeakMap<
  Service,
  Map<
    string,
    { thread: string; text: string; revision: number; result: Promise<string> }
  >
>();
export async function sendGroup(
  s: Service,
  route: Interpret,
  thread: string,
  body: unknown,
  assess = assessGroupHelp,
) {
  const data = send.parse(body);
  const active = pending.get(s) ?? new Map();
  pending.set(s, active);
  const other = active.get(data.key);
  if (other) {
    if (
      other.text !== data.text ||
      other.thread !== thread ||
      other.revision !== data.revision
    )
      throw stale();
    return other.result;
  }
  const result = dispatchGroup(s, route, thread, data, assess);
  active.set(data.key, {
    thread,
    text: data.text,
    revision: data.revision,
    result,
  });
  try {
    return await result;
  } finally {
    active.delete(data.key);
  }
}

async function dispatchGroup(
  s: Service,
  route: Interpret,
  thread: string,
  { key, text: raw, revision }: z.infer<typeof send>,
  assess: typeof assessGroupHelp,
) {
  const { db } = s;
  const text = redact(raw);
  function duplicate() {
    const old = db.one(
      "SELECT thread_id,content FROM bot_group_turns WHERE id=?",
      key,
    );
    if (old && (old.thread_id !== thread || old.content !== text))
      throw stale();
    return !!old;
  }
  if (duplicate()) return key;
  const group = db.must(
    "SELECT group_id FROM bot_group_threads WHERE id=?",
    thread,
  ).group_id;
  const roster = () => {
    if (
      db.must("SELECT revision FROM bot_groups WHERE id=?", group).revision !==
      revision
    )
      throw stale();
    const ids = groups(db, group)[0].members;
    return {
      ids,
      bots: routingBots(db)
        .filter((b) => ids.includes(b.id))
        .map(({ id, name, role }) => ({ id, name, role })),
    };
  };
  const { bots } = roster();
  const record = () =>
    db.one(
      "SELECT * FROM task_briefs WHERE scope='group' AND thread=?",
      thread,
    );
  const brief = record();
  const last = db.one(
    "SELECT seq FROM bot_group_turns WHERE thread_id=? ORDER BY seq DESC LIMIT 1",
    thread,
  )?.seq;
  const history = groupHistory(db, thread, revision, brief?.boundary ?? 0);
  let plan: Intent | undefined;
  const mention = text.startsWith("@");
  const candidates = mention ? [] : volunteers(db, thread);
  let choice = mention
    ? undefined
    : voluntary(
        db,
        thread,
        text,
        brief?.boundary ?? 0,
        !!(bots.length || candidates.length),
      );
  const unchanged = () => {
    const current = roster();
    if (brief?.version !== record()?.version) throw stale();
    if (
      db.one(
        "SELECT seq FROM bot_group_turns WHERE thread_id=? ORDER BY seq DESC LIMIT 1",
        thread,
      )?.seq !== last
    )
      throw stale();
    if (
      !mention &&
      JSON.stringify(candidates) !== JSON.stringify(volunteers(db, thread))
    )
      throw stale();
    return current;
  };
  if (!choice && candidates.length) {
    choice = await contextualChoice(db, thread, candidates, assess, {
      text,
      recent: history,
      record: briefText(brief?.fields),
      automatic: !!bots.length,
    });
    if (duplicate()) return key;
    if (!choice && JSON.stringify(unchanged().bots) !== JSON.stringify(bots))
      throw stale();
  }
  if (!mention && !choice) {
    if (!bots.length) throw unavailable();
    const actions = await route(
      {
        text,
        bots,
        allowTeam: bots.length >= 2,
        goals: [],
        projects: [],
        replyTargets: [],
        recentFocus: briefText(brief?.fields),
        replyText: null,
        recent: history,
        localTime: new Date().toString(),
      },
      execMeter(db, null),
    );
    if (actions.length !== 1) throw unavailable();
    plan = actions[0];
  }
  return db.tx(() => {
    if (duplicate()) return key;
    const current = unchanged();
    const available = (id: string) =>
      current.bots.some((b) => b.id === id) && bots.some((b) => b.id === id);
    let root: string | null = null,
      answer: string | null = null;
    if (choice) {
      if (choice.botId) {
        if (!current.ids.includes(choice.botId)) throw stale();
        const bot = db.must(
          "SELECT * FROM custom_bots WHERE id=?",
          choice.botId,
        );
        root = queuePlan(s, [
          { bot, request: text, stage: 0, readOnly: true },
        ]).goal;
      } else if (choice.reason === "ask") {
        answer = say(
          "Who should help and what should they check? Use @ to choose a member.",
        );
      } else if (choice.reason === "ambiguous") {
        answer = say(
          "Several members matched. Who should take this? Use @ to choose one.",
        );
      }
    } else if (
      plan &&
      ["talk", "clarify"].includes(plan.type) &&
      plan.text.trim()
    )
      answer = redact(plan.text);
    else if (
      plan &&
      (plan.type !== "work" ||
        plan.at ||
        plan.cadence !== "once" ||
        plan.target)
    )
      throw unavailable();
    else if (plan?.team?.length) {
      if (plan.botId || !plan.team.every((step) => available(step.botId)))
        throw unavailable();
      root = acceptTeam(s, plan.team, text, text.slice(0, 80)).goal;
    } else {
      const direct = plan ? undefined : mentionedBot(db, text);
      const selected =
        plan?.botId ||
        (!plan?.teamRequested && bots.length === 1 ? bots[0].id : "");
      const bot =
        direct?.bot ??
        (plan &&
          available(selected) &&
          db.one("SELECT * FROM custom_bots WHERE id=?", selected));
      if (
        !bot ||
        !current.ids.includes(bot.id) ||
        direct?.daily ||
        plan?.teamRequested
      )
        throw unavailable();
      root = queuePlan(s, [
        {
          bot,
          request: direct?.request ?? text,
          stage: 0,
        },
      ]).goal;
    }
    const at = now();
    db.run(
      "INSERT INTO bot_group_turns(id,thread_id,revision,content,created,root,answer) VALUES(?,?,?,?,?,?,?)",
      key,
      thread,
      revision,
      text,
      at,
      root,
      answer,
    );
    db.run(
      "INSERT INTO group_decisions VALUES(?,?,?)",
      key,
      choice?.reason ?? (mention ? "mention" : "automatic"),
      choice?.permission ?? null,
    );
    db.run(
      "UPDATE bot_group_threads SET updated=?,title=CASE WHEN title='' THEN ? ELSE title END WHERE id=?",
      at,
      text.slice(0, 80),
      thread,
    );
    db.run("UPDATE bot_groups SET updated=? WHERE id=?", at, group);
    return key;
  });
}
