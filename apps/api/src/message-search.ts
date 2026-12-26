import { setImmediate } from "node:timers/promises";
import { z } from "zod";
import type { MessageMatches } from "../../../packages/contracts/src/outputs.ts";
import { directReply } from "./bots.ts";
import type { Store } from "./db.ts";

const fields = {
  query: z.string().trim().min(1).max(160),
  before: z.number().int().safe().positive().optional(),
};
const search = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("main"), ...fields }).strict(),
  z
    .object({ scope: z.literal("bot"), id: z.string().uuid(), ...fields })
    .strict(),
  z
    .object({ scope: z.literal("group"), id: z.string().uuid(), ...fields })
    .strict(),
]);

// Search only message text. Approval cards are grouped controls in Main chat.
const sources = {
  main: `SELECT m.id, m.seq, m.created,
           CASE WHEN m.role='user' THEN m.body END question,
           CASE WHEN m.role='assistant' THEN m.body END reply
         FROM main_messages m WHERE m.seq < ?
         AND NOT EXISTS (SELECT 1 FROM inbox_items i WHERE i.id=substr(m.origin,7)
           AND m.origin='inbox:'||i.id AND i.kind='approval')
         ORDER BY m.seq DESC`,
  bot: `SELECT u.id, h.seq, u.created, u.content question, ${directReply} reply
        FROM bot_chat_rows h JOIN user_messages u ON u.id=h.message_id
        LEFT JOIN agent_runs r ON r.goal_id=u.goal_id AND r.key=u.id
        WHERE h.seq < ? AND h.chat_id=? AND EXISTS
          (SELECT 1 FROM bot_conversations c WHERE c.id=h.chat_id AND c.state='active')
        ORDER BY h.seq DESC`,
  group: `SELECT t.id, t.seq, t.created, t.content question, coalesce(t.answer,r.body) reply
          FROM bot_group_turns t LEFT JOIN bot_group_receipts r ON r.origin='plan:'||t.root
          WHERE t.seq < ? AND t.thread_id=? ORDER BY t.seq DESC`,
};

function excerpt(text: string | null, needle: string) {
  if (!text) return;
  const at = text.toLowerCase().indexOf(needle);
  if (at < 0) return;
  const start = Math.max(0, at - 16);
  const end = at + needle.length + 120;
  return (
    (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "")
  );
}

export async function searchMessages(
  db: Store,
  body: unknown,
): Promise<MessageMatches> {
  const input = search.parse(body);
  const needle = input.query.toLowerCase();
  const ids = input.scope === "main" ? [] : [input.id];
  const matches: MessageMatches["matches"] = [];
  let before = input.before ?? Number.MAX_SAFE_INTEGER;
  // Bound each synchronous read and yield between batches on long histories.
  // No message pages, run details or read receipts are loaded by the client.
  const batch = 200;
  for (;;) {
    const rows = db.all(
      sources[input.scope] + " LIMIT ?",
      before,
      ...ids,
      batch,
    );
    for (const row of rows) {
      const question = excerpt(row.question, needle);
      const reply = excerpt(row.reply, needle);
      if (!question && !reply) continue;
      if (matches.length === 25) return { matches, more: true };
      matches.push({
        id: row.id,
        seq: row.seq,
        created: row.created,
        question,
        reply,
      });
    }
    if (rows.length < batch) return { matches, more: false };
    before = rows.at(-1)!.seq;
    await setImmediate();
  }
}
