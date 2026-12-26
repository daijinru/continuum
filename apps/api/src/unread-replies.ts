import { z } from "zod";
import type { Store, Row } from "./db.ts";

// SQLite takes the other columns from the row with the unique minimum id.
// CROSS JOIN keeps the small pending set first. Starting from the owners
// would scan their entire history on every sidebar refresh.
export function withUnread(db: Store, kind: "bot" | "group", chats: Row[]) {
  const pending = db.all(
    kind === "bot"
      ? `SELECT c.bot_id owner,c.id thread,c.title,h.seq,min(u.id) first
       FROM unread_replies u CROSS JOIN bot_chat_rows h ON h.message_id=u.direct
       CROSS JOIN bot_conversations c ON c.id=h.chat_id
       WHERE c.state='active' GROUP BY c.bot_id`
      : `SELECT t.group_id owner,t.id thread,t.title,g.seq,min(u.id) first
       FROM unread_replies u CROSS JOIN bot_group_turns g ON g.id=u.group_turn
       CROSS JOIN bot_group_threads t ON t.id=g.thread_id GROUP BY t.group_id`,
  );
  const first = new Map(
    pending.map(({ owner, thread, title, seq }) => [
      owner,
      { thread, title, seq },
    ]),
  );
  return chats.map((chat) => ({ ...chat, unread: first.get(chat.id) }));
}

const receipt = z
  .object({
    ids: z.array(z.number().int().positive().safe()).min(1).max(80),
  })
  .strict();

export function markRepliesRead(db: Store, body: unknown) {
  const { ids } = receipt.parse(body);
  return db.run(
    "DELETE FROM unread_replies WHERE id IN (SELECT value FROM json_each(?))",
    JSON.stringify(ids),
  ).changes;
}
