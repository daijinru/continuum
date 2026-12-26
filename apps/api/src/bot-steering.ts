import { z } from "zod";
import { redact } from "../../../packages/agent-core/src/index.ts";
import { now, Problem, type Store } from "./db.ts";
import { say } from "./language.ts";
import { learnPreference } from "./bot-learning.ts";
import { runFolders } from "./bot-folders.ts";
import type { Service } from "./service.ts";

const id = z.string().uuid();
const target = z.object({ conversationId: id, key: id }).strict();
const steer = target.extend({
  run: id,
  text: z.string().trim().min(1).max(4000),
});
const expired = () =>
  new Problem(
    say(
      "This turn cannot take more input. Check the conversation and send a new turn if needed.",
    ),
    409,
  );

export function liveTurn(db: Store, bot: string, thread: string) {
  return db.one(
    `SELECT r.id,r.thread_id,r.turn_id,r.goal_id FROM bot_conversations c
 JOIN bot_conversation_goals g ON g.conversation_id=c.id
 JOIN bots b ON b.id=c.bot_id AND b.revision=g.revision
 JOIN agent_runs r ON r.goal_id=g.goal_id
 JOIN user_messages m ON m.id=r.key AND m.goal_id=r.goal_id
 LEFT JOIN bot_capabilities a ON a.bot_id=b.id LEFT JOIN run_capabilities ra ON ra.run_id=r.id
 LEFT JOIN task_briefs f ON f.scope='bot' AND f.thread=c.id LEFT JOIN run_briefs rf ON rf.run_id=r.id
 WHERE c.id=? AND c.bot_id=? AND c.state='active' AND r.provider='codex' AND r.status='running'
 AND r.finished IS NULL AND r.turn_id IS NOT NULL AND r.thread_id IS NOT NULL
 AND coalesce(a.revision,0)=coalesce(ra.revision,0) AND coalesce(f.version,0)=coalesce(rf.version,0)
 AND NOT EXISTS(SELECT 1 FROM run_withdrawals WHERE run_id=r.id)
 AND NOT EXISTS(SELECT 1 FROM routine_runs WHERE message=m.id)
 AND NOT EXISTS(SELECT 1 FROM user_messages WHERE goal_id=r.goal_id AND status='steering')
 AND r.goal_id IN (SELECT id FROM dispatchable_goals)`,
    thread,
    bot,
  );
}

export async function steerBot(s: Service, bot: string, body: unknown) {
  const { db } = s;
  const { conversationId, key, run, text } = steer.parse(body);
  const content = redact(text);
  const adapter = s.adapters.codex;
  const current = db.tx(() => {
    const prior = db.one(
      `SELECT m.content,m.scope,m.ref,c.id,c.bot_id FROM user_messages m
     LEFT JOIN bot_chat_rows h ON h.message_id=m.id LEFT JOIN bot_conversations c ON c.id=h.chat_id WHERE m.id=?`,
      key,
    );
    if (prior) {
      if (
        prior.scope !== "steer" ||
        prior.ref !== run ||
        prior.content !== content ||
        prior.id !== conversationId ||
        prior.bot_id !== bot
      )
        throw new Problem(say("Submission ID already used"), 409);
      return;
    }
    const active = liveTurn(db, bot, conversationId);
    if (!adapter.steer || active?.id !== run) throw expired();
    const workspace = db.runWorkspace(run);
    db.allowed(workspace);
    runFolders(db, active.goal_id, workspace);
    // This non-dispatchable receipt is durable before any bytes leave the service.
    db.run(
      "INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status) VALUES(?,?,'steer',?,?,?,'steering')",
      key,
      active.goal_id,
      run,
      content,
      now(),
    );
    return active;
  });
  if (!current) return key;
  let status = "unconfirmed";
  try {
    const result = await adapter.steer!(
      run,
      current.thread_id,
      current.turn_id,
      key,
      content,
    );
    if (result === "accepted") status = "steered";
    if (result === "rejected") status = "rejected";
  } catch {
    // A lost response cannot distinguish a successful send from a disconnection.
  }
  if (!s.closed)
    db.tx(() => {
      const result = db.run(
        "UPDATE user_messages SET status=? WHERE id=? AND status='steering'",
        status,
        key,
      );
      if (result.changes && status === "steered")
        learnPreference(db, current.goal_id, key);
    });
  return key;
}

export function queueRejected(db: Store, bot: string, body: unknown) {
  const { conversationId, key } = target.parse(body);
  const result = db.run(
    `UPDATE user_messages SET status='queued'
   WHERE id=? AND scope='steer' AND status IN ('rejected','queued') AND goal_id IN (
    SELECT g.goal_id FROM bot_conversation_goals g JOIN bot_conversations c ON c.id=g.conversation_id
    JOIN bots b ON b.id=c.bot_id AND b.revision=g.revision
    WHERE c.id=? AND c.bot_id=? AND c.state='active')`,
    key,
    conversationId,
    bot,
  );
  if (!result.changes) throw expired();
  return key;
}
