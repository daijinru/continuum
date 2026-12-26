import { z } from "zod";
import { redact } from "../../../packages/agent-core/src/index.ts";
import { type Store, now, uid, Problem } from "./db.ts";
import { say } from "./language.ts";
import type { Service } from "./service.ts";
import { botFolders } from "./bot-folders.ts";

// Called inside the enclosing send or notification transaction.
export function privateGoal(
  s: Service,
  id: string,
  thread: string,
  key: string,
) {
  const { db } = s;
  const bot = db.must("SELECT * FROM custom_bots WHERE id=?", id);
  db.must(
    "SELECT id FROM bot_conversations WHERE id=? AND bot_id=? AND state='active'",
    thread,
    id,
  );
  for (const folder of botFolders(db, id)) db.allowed(folder.id);
  const chat = db.one(
    "SELECT goal_id FROM bot_conversation_goals WHERE conversation_id=? AND revision=?",
    thread,
    bot.revision,
  );
  const goal =
    chat?.goal_id ??
    s.createCommission(
      "Bot · " + bot.name,
      key,
      undefined,
      false,
      undefined,
      undefined,
      bot,
    ).id;
  if (!chat) {
    // Legacy bot_goals requires a unique non-null number per private goal.
    // The actual environment revision is scoped to the conversation.
    db.run(
      "UPDATE bot_goals SET chat_revision=(SELECT coalesce(max(chat_revision),0)+1 FROM bot_goals WHERE bot_id=?) WHERE goal_id=?",
      id,
      goal,
    );
    db.run(
      "INSERT INTO bot_conversation_goals(goal_id,conversation_id,revision) VALUES(?,?,?)",
      goal,
      thread,
      bot.revision,
    );
  }
  return goal;
}

const fields = "id,title,updated,tokens,state='archived' archived";
const order = "ORDER BY state,updated DESC,rowid DESC";
export function conversations(db: Store, bot: string) {
  db.must("SELECT id FROM custom_bots WHERE id=?", bot);
  return db
    .all(
      `SELECT ${fields} FROM bot_conversations WHERE bot_id=? AND state<>'deleted' ${order}`,
      bot,
    )
    .map((row) => ({ ...row, archived: !!row.archived }));
}

export function conversation(db: Store, bot: string, id?: string) {
  const row =
    id === undefined
      ? db.must(
          `SELECT ${fields} FROM bot_conversations WHERE bot_id=? AND state<>'deleted' ${order} LIMIT 1`,
          bot,
        )
      : db.must(
          `SELECT ${fields} FROM bot_conversations WHERE bot_id=? AND id=? AND state<>'deleted'`,
          bot,
          id,
        );
  return {
    id: row.id,
    title: row.title,
    updated: row.updated,
    tokens: row.tokens,
    archived: !!row.archived,
  };
}

export function newConversation(db: Store, bot: string, id: string = uid()) {
  db.must("SELECT id FROM custom_bots WHERE id=?", bot);
  db.run(
    "INSERT INTO bot_conversations(id,bot_id,updated) VALUES(?,?,?)",
    id,
    bot,
    now(),
  );
  return id;
}

const change = z.discriminatedUnion("action", [
  z
    .object({
      id: z.string().uuid(),
      action: z.literal("rename"),
      title: z.string().trim().min(1).max(80),
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      action: z.enum(["archive", "restore", "delete"]),
    })
    .strict(),
]);

export function updateConversation(db: Store, bot: string, body: unknown) {
  const input = change.parse(body);
  const { id, action } = input;
  conversation(db, bot, id);
  if (action === "rename") {
    db.run(
      "UPDATE bot_conversations SET title=? WHERE id=?",
      redact(input.title),
      id,
    );
    return id;
  }
  if (
    action !== "restore" &&
    db.one(
      `SELECT 1 FROM private_reviews v JOIN user_messages m ON m.id=v.message WHERE v.thread=? AND m.status IN ('reviewing','needs_input')
    UNION ALL SELECT 1 FROM bot_conversation_goals c WHERE c.conversation_id=? AND (
    EXISTS(SELECT 1 FROM agent_runs r WHERE r.goal_id=c.goal_id AND r.finished IS NULL) OR
    EXISTS(SELECT 1 FROM user_messages u WHERE u.goal_id=c.goal_id AND u.status IN ('queued','dispatching'))
  )`,
      id,id,
    )
  )
    throw new Problem(
      say("Wait for the current Bot reply before editing."),
      409,
    );
  const state = { archive: "archived", restore: "active", delete: "deleted" }[
    action
  ];
  db.run("UPDATE bot_conversations SET state=? WHERE id=?", state, id);
  if (action === "restore") return id;
  // Keep runs and usage for auditing. Never reuse a removed conversation ID.
  const next = db.one(
    "SELECT id FROM bot_conversations WHERE bot_id=? AND state='active' ORDER BY updated DESC,rowid DESC LIMIT 1",
    bot,
  );
  return next?.id ?? newConversation(db, bot);
}
