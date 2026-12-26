import { z } from "zod";
import { directReply } from "./bots.ts";
import type { Store, Row } from "./db.ts";

// SQLite takes the other columns from the row with the unique minimum id.
// CROSS JOIN keeps the small pending set first. Starting from the owners
// would scan their entire history on every sidebar refresh.
export function withUnread(db: Store, kind: "bot" | "group", chats: Row[]) {
  const pending = db.all(
    kind === "bot"
      ? `SELECT c.bot_id owner,c.id thread,c.title,h.seq,min(u.id) first,u.manual
       FROM unread_replies u CROSS JOIN bot_chat_rows h ON h.message_id=u.direct
       CROSS JOIN bot_conversations c ON c.id=h.chat_id
       WHERE c.state='active' GROUP BY c.bot_id`
      : `SELECT t.group_id owner,t.id thread,t.title,g.seq,min(u.id) first,u.manual
       FROM unread_replies u CROSS JOIN bot_group_turns g ON g.id=u.group_turn
       CROSS JOIN bot_group_threads t ON t.id=g.thread_id GROUP BY t.group_id`,
  );
  const first = new Map(
    pending.map(({ owner, thread, title, seq, first, manual }) => [
      owner,
      { thread, title, seq, ...(manual ? { mark: first } : {}) },
    ]),
  );
  return chats.map((chat) => ({ ...chat, unread: first.get(chat.id) }));
}

const receipt = z
  .object({
    manual: z.boolean().default(false),
    ids: z.array(z.number().int().positive().safe()).min(1).max(80),
  })
  .strict();

export function markRepliesRead(db: Store, body: unknown) {
  const { ids, manual } = receipt.parse(body);
  return db.run(
    "DELETE FROM unread_replies WHERE manual=? AND id IN (SELECT value FROM json_each(?))",
    Number(manual),
    JSON.stringify(ids),
  ).changes;
}

const reminder = z
  .object({
    scope: z.enum(["bot", "group"]),
    id: z.string().uuid(),
  })
  .strict();

export function markReplyUnread(db: Store, body: unknown) {
  const { scope, id } = reminder.parse(body);
  const direct = scope === "bot";
  const column = direct ? "direct" : "group_turn";
  return db.tx(() => {
    // Only replies available in an active conversation can be revisited.
    db.must(
      direct
        ? `SELECT 1 FROM bot_chat_rows h JOIN bot_conversations c ON c.id=h.chat_id
         JOIN user_messages u ON u.id=h.message_id
         LEFT JOIN agent_runs r ON r.goal_id=u.goal_id AND r.key=u.id
         WHERE h.message_id=? AND c.state='active' AND ${directReply}<>''`
        : `SELECT 1 FROM bot_group_turns t LEFT JOIN bot_group_receipts r ON r.origin='plan:'||t.root
         WHERE t.id=? AND coalesce(t.answer,r.body)<>''`,
      id,
    );
    const existing = db.one(
      `SELECT id FROM unread_replies WHERE ${column}=? AND manual=1`,
      id,
    );
    if (existing) return existing.id;
    return db.must(
      `INSERT OR REPLACE INTO unread_replies(${column},manual) VALUES(?,1) RETURNING id`,
      id,
    ).id;
  });
}
