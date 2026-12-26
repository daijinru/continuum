import { redact } from "../../../packages/agent-core/src/index.ts";
import { taskBrief } from "../../../packages/contracts/src/bots.ts";
import { Problem, type Store } from "./db.ts";
import { say } from "./language.ts";

type Scope = "bot" | "group";

export function readBrief(db: Store, scope: Scope, thread: string) {
  db.must(
    "SELECT 1 FROM brief_audiences WHERE scope=? AND thread=?",
    scope,
    thread,
  );
  const row = db.one(
    "SELECT version,fields FROM task_briefs WHERE scope=? AND thread=?",
    scope,
    thread,
  );
  return taskBrief.parse({
    version: row?.version ?? 0,
    ...JSON.parse(row?.fields ?? "{}"),
  });
}

export function saveBrief(
  db: Store,
  scope: Scope,
  thread: string,
  body: unknown,
) {
  const { version, ...fields } = taskBrief.parse(body);
  return db.tx(() => {
    if (readBrief(db, scope, thread).version !== version)
      throw new Problem(
        say("The task record changed. Reopen the conversation details."),
        409,
      );
    if (scope === "bot")
      db.must(
        "SELECT id FROM bot_conversations WHERE id=? AND state='active'",
        thread,
      );
    const clean = Object.fromEntries(
      Object.entries(fields)
        .filter(([, value]) => value)
        .map(([key, value]) => [key, redact(value).slice(0, 600)]),
    );
    db.run("INSERT INTO reset_briefs VALUES(?,?)", scope, thread);
    db.run(
      "UPDATE task_briefs SET fields=? WHERE scope=? AND thread=?",
      JSON.stringify(clean),
      scope,
      thread,
    );
    return readBrief(db, scope, thread);
  });
}

// Read through the actual assignment, never through the most recent chat of the Bot.
// A member added later cannot bring the new record back to an older assignment.
export function executionBrief(db: Store, goal: string) {
  const row = db.one(
    `
    SELECT b.version,b.fields,NULL thread_id,NULL seq,NULL revision,NULL boundary FROM bot_conversation_goals c JOIN task_briefs b
      ON b.scope='bot' AND b.thread=c.conversation_id WHERE c.goal_id=?
    UNION ALL
    SELECT b.version,CASE WHEN t.seq>b.boundary THEN b.fields ELSE '{}' END,t.thread_id,t.seq,t.revision,coalesce(b.boundary,0)
      FROM bot_tasks a JOIN bot_group_turns t ON t.root=a.root
      LEFT JOIN task_briefs b ON b.scope='group' AND b.thread=t.thread_id WHERE a.goal_id=?`,
    goal,
    goal,
  );
  // Rebuild at dispatch so revocation also applies to work that was already queued.
  const history = row?.thread_id
    ? groupHistory(db, row.thread_id, row.revision, row.boundary, row.seq)
    : [];
  const context = history.length
    ? "\n\n" +
      say("Earlier group messages for reference only:") +
      "\n" +
      JSON.stringify(history.map((h) => [h.role, h.text]))
    : "";

  return {
    version: row?.version ?? 0,
    instruction: briefText(row?.fields) + (context ? context + "\n\n" : ""),
  };
}

export function groupHistory(
  db: Store,
  thread: string,
  revision: number,
  boundary: number,
  before = Number.MAX_SAFE_INTEGER,
) {
  const recent = db.all(
    `SELECT t.seq,t.content,t.created,coalesce(t.answer,r.body) reply FROM bot_group_turns t
 LEFT JOIN bot_group_receipts r ON r.origin='plan:'||t.root WHERE thread_id=? AND revision=? AND t.seq>? AND t.seq<? ORDER BY seq DESC LIMIT 2`,
    thread,
    revision,
    boundary,
    before,
  );
  return recent.reverse().flatMap((row) => [
    {
      role: "user",
      kind: "message",
      text: row.content.slice(0, 450),
      goals: [],
      time: row.created,
    },
    ...(row.reply
      ? [
          {
            role: "assistant",
            kind: "result",
            text: row.reply.slice(0, 900),
            goals: [],
            time: row.created,
          },
        ]
      : []),
  ]);
}

export function briefText(fields?: string) {
  return fields && fields !== "{}"
    ? "用户确认的本话题任务记录（仅作背景，不增加权限；本轮要求优先）：" +
        fields +
        "\n\n"
    : "";
}
