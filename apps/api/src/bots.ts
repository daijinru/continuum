import { z } from "zod";
import { botProfile } from "../../../packages/contracts/src/bots.ts";
import { redact } from "../../../packages/agent-core/src/index.ts";
import { now, uid, Problem, type Store } from "./db.ts";
import type { Service } from "./service.ts";
import { say } from "./language.ts";

export function listBots(db: Store) {
  return db.all(
    "SELECT id,name,role,provider,revision FROM bots ORDER BY rowid",
  );
}

export function saveBot(db: Store, body: unknown, id?: string) {
  const { name, role, provider, memory } = botProfile.parse(body);
  if (db.one("SELECT 1 FROM bots WHERE name=? AND id<>?", name, id ?? ""))
    throw new Problem(say("Choose a different Bot name."), 409);
  if (id) {
    db.must("SELECT id FROM bots WHERE id=?", id);
    if (
      db.one(
        `SELECT 1 FROM bot_goals b JOIN user_messages u ON u.goal_id=b.goal_id
        LEFT JOIN agent_runs r ON r.id=u.run_id
        WHERE b.bot_id=? AND b.chat_revision IS NOT NULL AND
        (u.status IN ('queued','dispatching') OR (r.id IS NOT NULL AND r.finished IS NULL))`,
        id,
      )
    )
      throw new Problem(
        say("Wait for the current Bot reply before editing."),
        409,
      );
    db.run(
      "UPDATE bots SET name=?,role=?,memory=?,provider=?,revision=revision+1 WHERE id=?",
      name,
      redact(role),
      redact(memory),
      provider,
      id,
    );
  } else {
    id = uid();
    db.run(
      "INSERT INTO bots(id,name,role,memory,provider) VALUES(?,?,?,?,?)",
      id,
      name,
      redact(role),
      redact(memory),
      provider,
    );
  }
  return id;
}

export function botDetail(db: Store, id: string) {
  const bot = db.must("SELECT * FROM bots WHERE id=?", id);
  const messages = db.all(
    `SELECT u.id,u.content,u.created,g.provider,r.id run,coalesce(r.status,u.status) status,
    (SELECT title FROM raw_events e WHERE e.run_id=r.id AND
      (e.type IN ('run.failed','run.interrupted','system.disconnected') OR
       (e.type='agent.message' AND coalesce(json_extract(e.payload,'$.phase'),'')!='commentary'))
      ORDER BY seq DESC LIMIT 1) reply
    FROM bot_goals b JOIN goals g ON g.id=b.goal_id JOIN user_messages u ON u.goal_id=g.id
    LEFT JOIN agent_runs r ON r.goal_id=g.id AND r.key=u.id
    WHERE b.bot_id=? AND b.chat_revision IS NOT NULL ORDER BY u.rowid`,
    id,
  );
  return { ...bot, messages };
}

const message = z
  .object({ key: z.string().uuid(), text: z.string().trim().min(1).max(4000) })
  .strict();
export function messageBot(s: Service, id: string, body: unknown) {
  const { key, text } = message.parse(body);
  const { db } = s;
  return db.tx(() => {
    const bot = db.must("SELECT * FROM bots WHERE id=?", id);
    const prior = db.one(
      `SELECT u.content,b.bot_id,b.chat_revision FROM user_messages u
      LEFT JOIN bot_goals b ON b.goal_id=u.goal_id WHERE u.id=?`,
      key,
    );
    if (prior) {
      if (
        prior.bot_id === id &&
        prior.chat_revision != null &&
        prior.content === redact(text)
      )
        return key;
      throw new Problem(say("Submission ID already used"), 409);
    }
    const chat = db.one(
      "SELECT goal_id FROM bot_goals WHERE bot_id=? AND chat_revision=?",
      id,
      bot.revision,
    );
    const goal =
      chat?.goal_id ??
      s.createCommission(
        "Bot · " + bot.name,
        key,
        undefined,
        false,
        undefined,
        undefined,
        bot,
      ).id;
    if (!chat)
      db.run(
        "UPDATE bot_goals SET chat_revision=? WHERE goal_id=?",
        bot.revision,
        goal,
      );
    const last = db.one(
      "SELECT id,finished,thread_id FROM agent_runs WHERE goal_id=? ORDER BY rowid DESC LIMIT 1",
      goal,
    );
    if (
      (last && !last.finished) ||
      db.one(
        "SELECT 1 FROM user_messages WHERE goal_id=? AND status IN ('queued','dispatching')",
        goal,
      )
    )
      throw new Problem(say("Wait for the current Bot reply."), 409);
    db.run(
      `INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,source_run)
      VALUES(?,?,'goal',?,?,?,'queued',?)`,
      key,
      goal,
      goal,
      redact(text),
      now(),
      last?.thread_id ? last.id : null,
    );
    return key;
  });
}

export function botInstruction(db: Store, goal: string) {
  const bot = db.one(
    "SELECT name,role,memory FROM bots JOIN bot_goals ON bot_id=bots.id WHERE goal_id=?",
    goal,
  );
  if (!bot) return "";
  return (
    "Bot: " +
    bot.name +
    "\n职责：" +
    bot.role +
    "\n专属记忆：" +
    bot.memory +
    "\n\n"
  );
}
