import { authoredPhrase, type assessGroupHelp } from "./main-model.ts";
import { execMeter } from "./usage.ts";
import { Problem, type Store } from "./db.ts";
import { limitReason } from "./bot-budget.ts";

export function participation(db: Store, id: string) {
  const row = db.one(
    "SELECT topics,follow FROM group_participation WHERE bot_id=?",
    id,
  );
  return {
    topics: JSON.parse(row?.topics ?? "[]") as string[],
    follow: !!row?.follow,
    contextual: !!db.one("SELECT 1 FROM context_volunteers WHERE bot_id=?", id),
  };
}

export function saveParticipation(
  db: Store,
  id: string,
  patch: { topics?: string[]; follow?: boolean; contextual?: boolean },
) {
  if (
    patch.topics === undefined &&
    patch.follow === undefined &&
    patch.contextual === undefined
  )
    return;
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
  if (patch.contextual !== undefined && patch.contextual !== old.contextual) {
    db.run(
      patch.contextual
        ? "INSERT INTO context_volunteers VALUES(?)"
        : "DELETE FROM context_volunteers WHERE bot_id=?",
      id,
    );
    db.run(
      "UPDATE group_participation SET revision=revision+1 WHERE bot_id=?",
      id,
    );
  }
}

export type Choice = {
  reason:
    | "topic"
    | "follow"
    | "limit"
    | "busy"
    | "quiet"
    | "ambiguous"
    | "context"
    | "ask"
    | "unavailable"
    | "pass";
  botId?: string;
  permission?: number;
};

function topicBusy(db: Store, thread: string) {
  return !!db.one(
    `SELECT 1 FROM bot_group_turns t WHERE thread_id=? AND root IS NOT NULL
     AND NOT EXISTS(SELECT 1 FROM bot_group_receipts r WHERE r.origin='plan:'||t.root)`,
    thread,
  );
}

export function volunteers(db: Store, thread: string) {
  return db
    .all(
      `SELECT b.id,b.name,b.role,p.revision FROM bot_group_threads t
    JOIN bot_group_members m USING(group_id) JOIN context_volunteers v USING(bot_id)
    JOIN group_participation p USING(bot_id) JOIN custom_bots b ON b.id=m.bot_id
    WHERE t.id=? ORDER BY b.id`,
      thread,
    )
    .map(({ id, name, role, revision }) => ({
      id,
      name,
      role,
      revision,
      limited: !!limitReason(db, id, 0),
    }));
}

// Only a new user turn can trigger voluntary work. A Bot reply is never an input event.
export function voluntary(
  db: Store,
  thread: string,
  text: string,
  boundary: number,
  automatic: boolean,
): Choice | undefined {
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
  if (topicBusy(db, thread)) return { reason: "busy" };
  return {
    reason: follow ? "follow" : "topic",
    botId: choice.bot_id,
    permission: choice.revision,
  };
}

export function revokedParticipation(db: Store, goal: string) {
  return !!db.one(
    `SELECT 1 FROM bot_group_turns t JOIN group_decisions d ON d.turn=t.id
   JOIN bot_group_threads th ON th.id=t.thread_id JOIN bot_groups g ON g.id=th.group_id
   JOIN bot_goals b ON b.goal_id=t.root LEFT JOIN group_participation p ON p.bot_id=b.bot_id
   WHERE t.root=? AND d.permission IS NOT NULL AND (g.revision<>t.revision OR p.revision IS NOT d.permission
     OR (d.reason='context' AND EXISTS(SELECT 1 FROM task_briefs f
       WHERE f.scope='group' AND f.thread=th.id AND f.boundary>=t.seq))
     OR NOT EXISTS(SELECT 1 FROM bot_group_members WHERE group_id=g.id AND bot_id=b.bot_id))`,
    goal,
  );
}

// The model can point to an eligible role and evidence, never supply the task,
// permissions or reply. Only the existing coordinator handles ordinary assignments.
export async function contextualChoice(
  db: Store,
  thread: string,
  candidates: ReturnType<typeof volunteers>,
  assess: typeof assessGroupHelp,
  input: Omit<Parameters<typeof assessGroupHelp>[0], "members">,
): Promise<Choice | undefined> {
  const { text, automatic } = input;
  const trivial =
    /^(?:大家好|你好|收到|好的?|明白了?|谢谢(?:大家)?|辛苦了|不用回复|无需处理|ok(?:ay)?|thanks?(?: you)?|got it|hi|hello|noted|no (?:reply|action) needed)[\s!！。,.，]*$/iu;
  if (trivial.test(text) || !/[\p{L}\p{N}]/u.test(text))
    return { reason: "pass" };
  if (topicBusy(db, thread)) return { reason: "busy" };
  const eligible = candidates.filter((b) => !b.limited);
  if (!eligible.length) return automatic ? undefined : { reason: "limit" };
  let choice: Awaited<ReturnType<typeof assess>>;
  try {
    choice = await assess(
      {
        ...input,
        members: eligible.map(({ id, name, role }) => ({ id, name, role })),
      },
      execMeter(db, null),
    );
  } catch (error) {
    return {
      reason:
        error instanceof Problem && error.statusCode === 429
          ? "limit"
          : "unavailable",
    };
  }
  if (choice.decision === "quiet") return { reason: "pass" };
  if (choice.decision === "automatic" && automatic) return;
  if (!authoredPhrase(text, choice.evidence)) return { reason: "unavailable" };
  if (choice.decision === "ask") return { reason: "ask" };
  const bot = eligible.find((b) => b.id === choice.botId);
  if (choice.decision !== "help" || !bot) return { reason: "unavailable" };
  return { reason: "context", botId: bot.id, permission: bot.revision };
}
