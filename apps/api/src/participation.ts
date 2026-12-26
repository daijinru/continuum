import type { Store } from "./db.ts";
import { limitReason } from "./bot-budget.ts";

export function participation(db: Store, id: string) {
  const row = db.one(
    "SELECT topics,follow FROM group_participation WHERE bot_id=?",
    id,
  );
  return {
    topics: JSON.parse(row?.topics ?? "[]") as string[],
    follow: !!row?.follow,
  };
}

export function saveParticipation(
  db: Store,
  id: string,
  patch: { topics?: string[]; follow?: boolean },
) {
  if (patch.topics === undefined && patch.follow === undefined) return;
  const old = participation(db, id);
  const topics = JSON.stringify([...new Set(patch.topics ?? old.topics)]);
  const follow = Number(patch.follow ?? old.follow);
  db.run(
    `INSERT INTO group_participation VALUES(?,?,?,1)
   ON CONFLICT(bot_id) DO UPDATE SET topics=excluded.topics,follow=excluded.follow,revision=revision+1
   WHERE topics<>excluded.topics OR follow<>excluded.follow`,
    id,
    topics,
    follow,
  );
}

// Only a new user turn can trigger voluntary work. A Bot reply is never an input event.
export function voluntary(
  db: Store,
  thread: string,
  text: string,
  boundary: number,
  automatic: boolean,
) {
  const roster = db.all(
    `SELECT p.* FROM bot_group_threads t JOIN bot_group_members m USING(group_id)
   JOIN group_participation p USING(bot_id) WHERE t.id=? AND (p.follow OR p.topics<>'[]')`,
    thread,
  );
  if (!roster.length) return;
  const previous = db.one(
    `SELECT t.root,b.bot_id,r.kind FROM bot_group_turns t
   LEFT JOIN bot_goals b ON b.goal_id=t.root LEFT JOIN bot_group_receipts r ON r.origin='plan:'||t.root
   WHERE t.thread_id=? AND t.seq>? ORDER BY t.seq DESC LIMIT 1`,
    thread,
    boundary,
  );
  const follow =
    previous?.kind === "result" &&
    /^(继续|接着|跟进|continue\b|follow up\b)/i.test(text)
      ? roster.find((b) => b.follow && b.bot_id === previous.bot_id)
      : undefined;
  const hits = roster.filter((b) =>
    (JSON.parse(b.topics) as string[]).some((topic) =>
      text.toLowerCase().includes(topic.toLowerCase()),
    ),
  );
  if (!follow && hits.length > 1) return { reason: "ambiguous" };
  const choice = follow ?? hits[0];
  if (!choice) return automatic ? undefined : { reason: "quiet" };
  if (limitReason(db, choice.bot_id, 0)) return { reason: "limit" };
  if (
    db.one(
      `SELECT 1 FROM bot_group_turns t WHERE thread_id=? AND root IS NOT NULL
     AND NOT EXISTS(SELECT 1 FROM bot_group_receipts r WHERE r.origin='plan:'||t.root)`,
      thread,
    )
  )
    return { reason: "busy" };
  return {
    reason: follow ? "follow" : "topic",
    bot: db.must("SELECT * FROM custom_bots WHERE id=?", choice.bot_id),
    permission: choice.revision,
  };
}

export function revokedParticipation(db: Store, goal: string) {
  return !!db.one(
    `SELECT 1 FROM bot_group_turns t JOIN group_decisions d ON d.turn=t.id
   JOIN bot_group_threads th ON th.id=t.thread_id JOIN bot_groups g ON g.id=th.group_id
   JOIN bot_goals b ON b.goal_id=t.root LEFT JOIN group_participation p ON p.bot_id=b.bot_id
   WHERE t.root=? AND d.permission IS NOT NULL AND (g.revision<>t.revision OR p.revision IS NOT d.permission
     OR NOT EXISTS(SELECT 1 FROM bot_group_members WHERE group_id=g.id AND bot_id=b.bot_id))`,
    goal,
  );
}
