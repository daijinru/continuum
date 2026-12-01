import { type Row, type Store } from "./db.ts";
import { requiresApprovalToStart } from "./project-choices.ts";
import { memoryCommand } from "./memory-requests.ts";
import { chinese } from "./messages.ts";

const routingQuestions = new Set<string>(
  (
    [
      "Should I start a new assignment for this batch, or repeat the previous one?",
      "Which assignment should resume? Reply to its message.",
      "Which assignment should pause? Give its name.",
      "Which assignment do you mean? Give its name or reply to its message.",
      "I couldn't recover a reply. Please send your last message again.",
    ] as const
  ).flatMap((key) => [key, chinese[key]]),
);

// Old releases persisted the first question and its source message even
// when no goal or worker existed yet.
export function pendingMaterial(db: Store, card?: Row) {
  if (
    !card ||
    card.role !== "assistant" ||
    card.kind !== "question" ||
    !card.body.trim() ||
    routingQuestions.has(card.body)
  )
    return;
  const parent = db.one(
    "SELECT request_id FROM main_intake_answers WHERE next_question_id=?",
    card.id,
  );
  if (!parent && card.origin !== "ack:" + card.reply_to) return;
  const answered = db.one(
    `SELECT u.body FROM main_intake_answers a
    JOIN main_messages u ON u.id=a.answer_id WHERE a.question_id=?`,
    card.id,
  );
  const original = db.one(
    `SELECT u.id,u.body FROM main_messages u WHERE u.id=? AND u.role='user'
    AND u.reply_goal IS NULL AND u.reply_to IS NULL`,
    parent?.request_id ?? card.reply_to,
  );
  if (
    !original ||
    memoryCommand(original.body) ||
    (!answered &&
      db.one(
        "SELECT 1 FROM main_refs WHERE message_id IN (?,?)",
        original.id,
        card.id,
      ))
  )
    return;
  const previous = db.all(
    `SELECT u.body,a.kind FROM main_intake_answers a
    JOIN main_messages u ON u.id=a.answer_id WHERE a.request_id=? AND a.next_question_id IS NOT NULL
    ORDER BY u.seq`,
    original.id,
  );
  return {
    question: card.id,
    questionText: card.body as string,
    original: original.id,
    request: original.body as string,
    answered: answered?.body as string | undefined,
    previous: previous.map((p) => p.body as string),
    needsApproval:
      requiresApprovalToStart(original.body) ||
      previous.some((p) => p.kind === "held"),
  };
}

export function linkMaterialAssignment(
  db: Store,
  answer: string,
  goal: string,
) {
  db.run(
    `WITH steps AS (
    SELECT * FROM main_intake_answers WHERE request_id=(
      SELECT request_id FROM main_intake_answers WHERE answer_id=? AND kind='complete')
  ), messages(id) AS (
    SELECT request_id FROM steps UNION SELECT question_id FROM steps UNION SELECT answer_id FROM steps
  )
  INSERT OR IGNORE INTO main_refs(message_id,goal_id) SELECT id,? FROM messages`,
    answer,
    goal,
  );
}
