import { toUSVString } from "node:util";
import { now, Problem, type Row, type Store } from "./db.ts";
import { say } from "./language.ts";
import { post } from "./main-messages.ts";

export function followupFor(db: Store, message: Row) {
  // Several acknowledgements may point to one undecided proposal. Approval
  // through any of them must consume the same durable question.
  if (message.origin?.startsWith("followup-clarify:hold:")) {
    message = db.must("SELECT * FROM main_messages WHERE id=?", message.origin.split(":")[2]);
  } else if (!message.origin?.startsWith("followup-clarify:")) {
    const proposal = db.one(`SELECT m.* FROM followup_clarifications c JOIN main_messages m ON m.id=c.message_id
      WHERE c.question_id=? AND c.resolved_by IS NULL AND m.origin LIKE 'followup-clarify:plan:%'
      ORDER BY m.seq DESC LIMIT 1`, message.id);
    if (proposal) message = proposal;
  }
  const choice = message.origin?.startsWith("followup-clarify:")
    ? db.must(
        `SELECT c.*,r.body request FROM followup_clarifications c
     JOIN main_messages r ON r.id=c.request_id WHERE c.message_id=?`,
        message.id,
      )
    : undefined;
  const clarification = choice && {
    id: String(choice.message_id),
    requestId: String(choice.request_id),
    questionId: String(choice.question_id),
    request: String(choice.request),
    question: String(message.body),
    ...(message.origin.startsWith("followup-clarify:plan:") ? { plan: true as const } : {}),
  };
  if (choice)
    message = db.must(
      "SELECT * FROM main_messages WHERE id=?",
      choice.question_id,
    );
  const saved = db.one(
    "SELECT * FROM followup_questions WHERE message_id=?",
    message.id,
  );
  // Live questions are tied to the exact provider event. Older unmarked
  // questions can still be answered by replying to the terminal result.
  const live =
    message.origin?.startsWith("event:") && message.kind === "question"
      ? db.one(
          "SELECT run_id,json_extract(payload,'$.followup') question FROM raw_events WHERE id=?",
          message.id,
        )
      : undefined;
  if (!saved && !live) {
    if (
      !["result", "history"].includes(message.kind) ||
      !message.origin?.startsWith("run:")
    )
      return;
    // A current final delivery explicitly reported that no answer is required.
    // Older prose-only results may still be asking for information.
    const last = db.one(
      `SELECT json_extract(payload,'$.structuredDelivery') structured FROM raw_events
      WHERE run_id=? AND type='agent.message' ORDER BY seq DESC LIMIT 1`,
      message.origin.slice(4),
    );
    if (last?.structured) return;
  }
  const run = db.one(
    "SELECT r.id,r.goal_id,r.thread_id,r.status,g.description assignment FROM agent_runs r JOIN goals g ON g.id=r.goal_id WHERE r.id=?",
    saved?.run_id ?? live?.run_id ?? message.origin.slice(4),
  );
  if (
    !run ||
    (run.status !== "succeeded" &&
      !(
        (live || saved) &&
        ["starting", "running", "waiting_approval"].includes(run.status)
      ))
  )
    return;

  const pending =
    saved?.answer_id &&
    db.one(
      "SELECT message_id,question FROM followup_questions WHERE run_id=? AND answer_id IS NULL",
      run.id,
    );
  return {
    run: String(run.id),
    goal: String(run.goal_id),
    assignment: String(run.assignment),
    ...(!saved && !live ? { unmarkedResult: true as const } : {}),
    currentRevision: threadRevision(db, run.goal_id, run.thread_id),
    clarification,
    message: String(pending?.message_id ?? message.id),
    question: String(
      pending?.question ?? saved?.question ?? live?.question ?? message.body,
    ),
    original: live
      ? message.body
      : (db.one(
          "SELECT body FROM main_messages WHERE origin=?",
          "run:" + run.id,
        )?.body ?? message.body),
    answers: answersFor(db, run.id),
  };
}

function answersFor(db: Store, run: string) {
  return db
    .all(
      `SELECT f.question, f.answer_kind, coalesce(f.answer_text,m.body) answer, r.body clarified_request FROM followup_questions f
    JOIN main_messages m ON m.id=f.answer_id
    LEFT JOIN followup_clarifications c ON c.resolved_by=m.id
    LEFT JOIN main_messages r ON r.id=c.request_id WHERE f.run_id=? ORDER BY m.seq`,
      run,
    )
    .map((row) => ({
      question: String(row.question),
      revised: row.answer_kind === "revision",
      answer: [row.clarified_request, row.answer].filter(Boolean).join("\n"),
    }));
}

const words = new Intl.Segmenter("zh", { granularity: "word" });

// Routing only needs enough context to decide who should receive the new message.
// The original worker still receives every answer through followupInstruction.
export function routingAnswers(answers: Followup["answers"], request: string) {
  const terms = new Set<string>();
  for (const part of words.segment(request.normalize("NFC").toLowerCase())) {
    if (part.isWordLike && part.segment.length >= 2) terms.add(part.segment);
    if (terms.size === 32) break;
  }
  const matches = answers.map(({ question, answer }) => {
    const searchable = (question + "\n" + answer).normalize("NFC").toLowerCase();
    return [...terms].filter(term => searchable.includes(term));
  });
  const counts = new Map<string, number>();
  for (const row of matches) {
    for (const term of row) counts.set(term, (counts.get(term) ?? 0) + 1);
  }
  const ranked = matches.map((row, index) => {
    const term = row.sort((a, b) => counts.get(a)! - counts.get(b)! || b.length - a.length)[0];
    return { index, term, frequency: term ? counts.get(term)! : Infinity };
  });
  const selected = new Set<number>();
  if (answers.length) {
    selected.add(0);
    selected.add(answers.length - 1);
  }
  const relevant = ranked.toSorted((a, b) =>
    a.frequency - b.frequency || (b.term?.length ?? 0) - (a.term?.length ?? 0) || b.index - a.index);
  for (const { index } of relevant) {
    if (selected.size >= 4) break;
    selected.add(index);
  }
  const excerpts = [...selected].sort((a, b) => a - b).map(index => {
    const { question, revised, answer } = answers[index];
    return { number: index + 1, question: excerpt(question, 100), revised, answer: excerpt(answer, 300, ranked[index].term) };
  });
  return { total: answers.length, excerpts };
}

function excerpt(value: string, limit: number, term?: string) {
  if (value.length <= limit) return value;
  value = value.normalize("NFC");
  const at = term ? value.toLowerCase().indexOf(term) : -1;
  // Keep the matching passage, or the beginning and end of undirected material.
  const start = Math.max(0, Math.min(at - Math.floor(limit / 3), value.length - limit + 2));
  const clipped = start > 0
    ? "…" + value.slice(start, start + limit - 2) + "…"
    : value.slice(0, limit - 61) + "…" + value.slice(-60);
  return toUSVString(clipped);
}

// Use the user's actual answers in the resumed execution, including partial
// replies that never reached the provider. The queue key is the final reply ID.
export function followupInstruction(
  db: Store,
  goalId: string,
  key: string,
  thread: string | null,
) {
  const source = db.one(
    `SELECT f.run_id FROM followup_questions f JOIN user_messages u ON u.id=f.answer_id
      WHERE u.id=? AND u.goal_id=? AND u.source_run=f.run_id`,
    key,
    goalId,
  );
  const answers = source ? answersFor(db, source.run_id) : [];
  const material = answers.filter((entry) => !entry.revised);
  let instruction = material.length
    ? "\n继续原委托，以下是这次追问收到的资料：\n" +
      material
        .map((entry) => entry.question + "\n用户回复：" + entry.answer)
        .join("\n")
    : "";
  const revision =
    answers.findLast((entry) => entry.revised)?.answer ??
    threadRevision(db, goalId, thread);
  if (revision)
    instruction +=
      "\n用户已修改这项委托的要求。按以下原话执行本轮工作，与旧描述或追问冲突的要求以这条为准。只追问完成新要求仍然缺少的必要资料。\n" +
      revision;
  return instruction;
}

// A fresh run on another thread keeps its own requirements.
function threadRevision(
  db: Store,
  goal: string,
  thread: string | null,
): string | undefined {
  if (!thread) return;
  return db.one(
    `SELECT coalesce(f.answer_text,m.body) body FROM followup_questions f
    JOIN agent_runs r ON r.id=f.run_id JOIN main_messages m ON m.id=f.answer_id
    WHERE r.goal_id=? AND r.thread_id=? AND f.answer_kind='revision' ORDER BY m.seq DESC LIMIT 1`,
    goal,
    thread,
  )?.body;
}

export function waitingFor(db: Store, run: string) {
  return db.one(
    `SELECT question,
    (SELECT coalesce(p.answer_text,m.body) FROM followup_questions p JOIN main_messages m ON m.id=p.answer_id
     WHERE p.run_id=f.run_id ORDER BY m.seq DESC LIMIT 1) last_answer
    FROM followup_questions f WHERE f.run_id=? AND f.answer_id IS NULL`,
    run,
  );
}

export type Followup = NonNullable<ReturnType<typeof followupFor>>;

export function askFollowupClarification(
  db: Store,
  target: Followup,
  user: string,
  question: string,
  plan?: "proposed" | "held" | "accepted",
) {
  if (plan === "held" && target.clarification?.plan) {
    if (!db.one("SELECT 1 FROM followup_clarifications WHERE message_id=? AND resolved_by IS NULL", target.clarification.id))
      throw new Problem(say("This clarification was already answered. Check the latest message."), 409);
    post(db, "assistant", "question", question, [target.goal],
      "followup-clarify:hold:" + target.clarification.id + ":" + user, user);
    return;
  }
  const proposedPlan = plan === "proposed";
  const id = post(
    db,
    "assistant",
    "question",
    question,
    [target.goal],
    (proposedPlan ? "followup-clarify:plan:" : "followup-clarify:") + user,
    user,
  );
  db.run(
    "INSERT INTO followup_clarifications(message_id,question_id,request_id) VALUES(?,?,?)",
    id,
    target.message,
    proposedPlan ? user : target.clarification?.requestId ?? user,
  );
}

export function resolveFollowupClarification(
  db: Store,
  target: Followup,
  user: string,
) {
  const choice = target.clarification;
  if (
    choice &&
    (choice.questionId !== target.message ||
      !db.run(
        "UPDATE followup_clarifications SET resolved_by=? WHERE message_id=? AND resolved_by IS NULL",
        user,
        choice.id,
      ).changes)
  )
    throw new Problem(
      say("This clarification was already answered. Check the latest message."),
      409,
    );
}

// Called inside the transaction that records the reply, after interpretation.
export function answerFollowup(
  db: Store,
  target: Followup,
  user: string,
  text: string,
  {
    missing,
    revised = false,
    clause,
  }: { missing?: string; revised?: boolean; clause?: string } = {},
) {
  const latest = db.one(
    "SELECT id,status FROM agent_runs WHERE goal_id=? ORDER BY created DESC,rowid DESC LIMIT 1",
    target.goal,
  );
  const open = db.one(
    "SELECT answer_id FROM followup_questions WHERE message_id=?",
    target.message,
  );
  const canContinue = db.one(
    "SELECT id FROM dispatchable_goals WHERE id=?",
    target.goal,
  );
  const queued = db.one(
    "SELECT id FROM user_messages WHERE goal_id=? AND status IN ('queued','dispatching')",
    target.goal,
  );
  const waiting = db.one(
    "SELECT message_id FROM followup_questions WHERE run_id=? AND answer_id IS NULL",
    target.run,
  );
  if (
    (waiting && waiting.message_id !== target.message) ||
    !canContinue ||
    queued ||
    latest?.id !== target.run ||
    !["running", "starting", "waiting_approval", "succeeded"].includes(
      latest.status,
    ) ||
    open?.answer_id
  )
    return false;
  db.run(
    `INSERT INTO followup_questions(message_id,run_id,question,answer_id,answer_kind,answer_text) VALUES(?,?,?,?,?,?)
    ON CONFLICT(message_id) DO UPDATE SET answer_id=excluded.answer_id,answer_kind=excluded.answer_kind,answer_text=excluded.answer_text`,
    target.message,
    target.run,
    target.question,
    user,
    revised ? "revision" : "information",
    clause ?? null,
  );
  if (!missing) {
    db.run(
      `INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,source_run)
      VALUES(?,?,'goal',?,?,?,'queued',?)`,
      user,
      target.goal,
      target.goal,
      text,
      now(),
      target.run,
    );
  }
  return true;
}

export function askRemaining(
  db: Store,
  target: Followup,
  user: string,
  missing: string,
) {
  const id = post(
    db,
    "assistant",
    "question",
    missing,
    [target.goal],
    "followup:" + user,
    user,
  );
  db.run(
    "INSERT INTO followup_questions(message_id,run_id,question) VALUES(?,?,?)",
    id,
    target.run,
    missing,
  );
}
