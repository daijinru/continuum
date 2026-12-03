import { now, uid, type Row, type Store } from "./db.ts";

// A stored worker delivery may contain both a 4,000-character message and
// its separate required-input question. Batch receipts can be much longer.
export const maxQuotedText = 8_002;

// A reply follows stored message links even when another assignment or a
// restart intervenes. Keep the original source plus the most recent turns.
export function replyAncestors(db: Store, reply: Row) {
  if (!reply.reply_to) return [];
  return db.all(
    `WITH RECURSIVE chain(seq, reply_to) AS (
      SELECT seq,reply_to FROM main_messages WHERE id=? AND seq<?
      UNION ALL
      SELECT m.seq,m.reply_to FROM main_messages m JOIN chain c ON m.id=c.reply_to AND m.seq<c.seq
    ), retained AS (
      SELECT seq FROM chain ORDER BY (reply_to IS NULL) DESC,seq DESC LIMIT 6
    )
    SELECT m.id,m.role,m.kind,substr(m.body,1,?) body,m.created
    FROM retained JOIN main_messages m USING(seq) ORDER BY seq`,
    reply.reply_to, reply.seq, maxQuotedText,
  );
}

export function post(
  db: Store,
  role: "assistant" | "user",
  kind: string,
  body: string,
  ids: string[],
  origin: string,
  reply: string | null = null,
  id: string = uid(),
  replyGoal: string | null = null,
) {
  const created = db.run(
    "INSERT INTO main_messages(id,role,kind,body,reply_to,origin,created,reply_goal) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(origin) DO NOTHING",
    id,
    role,
    kind,
    body,
    reply,
    origin,
    now(),
    replyGoal,
  );
  if (!created.changes)
    return db.must("SELECT id FROM main_messages WHERE origin=?", origin)
      .id as string;
  for (const goal of new Set(ids))
    db.run("INSERT INTO main_refs VALUES(?,?)", id, goal);
  return id;
}
