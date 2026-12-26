import { z } from "zod";
import { redact } from "../../../packages/agent-core/src/index.ts";
import { botTasks, queuePlan, cancelPausedReview } from "./bot-tasks.ts";
import { now, Problem, type Store } from "./db.ts";
import { say } from "./language.ts";
import type { Service } from "./service.ts";

const id = z.string().uuid();
const request = z
  .object({
    key: id,
    conversationId: id,
    reviewers: z.array(id).min(1).max(3),
    text: z.string().trim().min(1).max(3000),
  })
  .strict();
const answer = z
  .object({
    key: id,
    conversationId: id,
    message: id,
    run: id,
    text: z.string().trim().min(1).max(2000),
  })
  .strict();
const stale = () =>
  new Problem(say("This review has changed. Refresh the topic."), 409);
function check(db: Store, bot: string, thread: string) {
  db.must(
    "SELECT 1 FROM bot_conversations WHERE id=? AND bot_id=? AND state='active'",
    thread,
    bot,
  );
}

export function requestReview(s: Service, bot: string, body: unknown) {
  const { db } = s;
  const { key, conversationId: thread, reviewers, text } = request.parse(body);
  const shared = redact(text);
  if (new Set([bot, ...reviewers]).size !== reviewers.length + 1)
    throw new Problem(say("Choose other Bots as reviewers."));
  return db.tx(() => {
    check(db, bot, thread);
    const prior = db.one(
      "SELECT v.thread,v.reviewers,u.content FROM user_messages u LEFT JOIN private_reviews v ON v.message=u.id WHERE u.id=?",
      key,
    );
    if (prior) {
      if (
        prior.thread !== thread ||
        prior.reviewers !== JSON.stringify(reviewers) ||
        prior.content !== shared
      )
        throw stale();
      return key;
    }
    const steps = [...reviewers, bot].map((member) => ({
      bot: db.must("SELECT * FROM custom_bots WHERE id=?", member),
      stage: member === bot ? 1 : 0,
      readOnly: true,
      isolatedReview: true,
      request:
        (member === bot
          ? "你是负责人。只依据明确分享的资料和成员的审查意见，向用户交付一份最终答复。"
          : "你是独立审查者。仅审查以下分享的材料，向负责人提供依据、问题和建议。") +
        "请勿调用工具。必要信息缺失时使用「待补充」提问。\n" +
        shared,
    }));
    const root = queuePlan(s, steps).goal;
    db.run(
      "INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status) VALUES(?,?,'review',?,?,?,'reviewing')",
      key,
      root,
      root,
      shared,
      now(),
    );
    db.run(
      "INSERT INTO private_reviews VALUES(?,?,?,?)",
      root,
      thread,
      key,
      JSON.stringify(reviewers),
    );
    db.run(
      "INSERT INTO bot_chat_rows(message_id,chat_id,version) VALUES(?,?,(SELECT coalesce(max(version),0)+1 FROM bot_chat_rows))",
      key,
      thread,
    );
    db.run(
      "UPDATE bot_conversations SET updated=?,title=CASE WHEN title='' THEN substr(?,1,48) ELSE title END WHERE id=?",
      now(),
      shared,
      thread,
    );
    return key;
  });
}

export function reviewSteps(db: Store, root: string, status: string) {
  return botTasks(db, root).map((t) => ({
    name: t.name,
    status: t.status,
    owner: t.goal_id === root,
    run: t.run,
    question:
      ["reviewing", "needs_input"].includes(status) && t.status === "succeeded"
        ? t.question
        : null,
  }));
}

export function stopReview(db: Store, bot: string, body: unknown) {
  const { conversationId, message, run } = answer
    .pick({ conversationId: true, message: true, run: true })
    .parse(body);
  return db.tx(() => {
    check(db, bot, conversationId);
    cancelPausedReview(db, conversationId, message, run);
    return message;
  });
}

export function answerReview(db: Store, bot: string, body: unknown) {
  const {
    conversationId: thread,
    message,
    run,
    key,
    text,
  } = answer.parse(body);
  const response = redact(text);
  return db.tx(() => {
    check(db, bot, thread);
    const review = db.must(
      "SELECT v.root,m.status FROM private_reviews v JOIN user_messages m ON m.id=v.message WHERE v.thread=? AND v.message=?",
      thread,
      message,
    );
    const prior = db.one(
      `SELECT a.source_run,t.root,u.content FROM user_messages u LEFT JOIN review_answers a ON a.message=u.id
   LEFT JOIN bot_tasks t ON t.task_key=a.task_key WHERE u.id=?`,
      key,
    );
    if (prior) {
      if (
        prior.root !== review.root ||
        prior.source_run !== run ||
        prior.content !== response
      )
        throw stale();
      return key;
    }
    const task = botTasks(db, review.root).find((t) => t.run === run);
    if (
      !["reviewing", "needs_input"].includes(review.status) ||
      !task?.question ||
      task.status !== "succeeded"
    )
      throw stale();
    db.run(
      `INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,source_run)
   VALUES(?,?,'goal',?,?,?,'queued',?)`,
      key,
      task.goal_id,
      task.goal_id,
      response,
      now(),
      run,
    );
    db.run("INSERT INTO review_answers VALUES(?,?,?)", key, task.task_key, run);
    db.run("UPDATE user_messages SET status='reviewing' WHERE id=?", message);
    return key;
  });
}
