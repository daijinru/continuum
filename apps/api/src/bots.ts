import { botFolders, saveFolders } from "./bot-folders.ts";
import { z } from "zod";
import { botProfile } from "../../../packages/contracts/src/bots.ts";
import { redact } from "../../../packages/agent-core/src/index.ts";
import { now, uid, Problem, type Store } from "./db.ts";
import type { Service } from "./service.ts";
import { say } from "./language.ts";

export function listBots(db: Store) {
  return db
    .all(
      `SELECT id,name,role,provider,revision,(SELECT avatar FROM bot_avatars WHERE bot_id=bots.id) avatar,
    coalesce(l.daily_runs,0) dailyRuns,coalesce(l.daily_tokens,0) dailyTokens,EXISTS(SELECT 1 FROM routing_bots WHERE bot_id=bots.id) automatic FROM bots LEFT JOIN bot_limits l ON l.bot_id=id WHERE id NOT IN (SELECT bot_id FROM main_bot) ORDER BY bots.rowid`,
    )
    .map((b) => ({
      ...b,
      id: b.id,
      name: b.name,
      avatar: b.avatar ?? undefined,
      automatic: !!b.automatic,
    }));
}

export function saveBot(db: Store, body: unknown, id?: string) {
  const {
    name,
    avatar,
    folders,
    role,
    provider,
    memory,
    automatic,
    dailyRuns,
    dailyTokens,
  } = botProfile.parse(body);
  if (db.one("SELECT 1 FROM bots WHERE name=? AND id<>?", name, id ?? ""))
    throw new Problem(say("Choose a different Bot name."), 409);
  if (id) {
    const previous = db.must(
      "SELECT provider,revision FROM custom_bots WHERE id=?",
      id,
    );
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
    const before = botFolders(db, id);
    saveFolders(db, id, provider, folders);
    // A revision identifies a CLI environment, so labels and budgets can change in place.
    const reset =
      provider !== previous.provider ||
      JSON.stringify(before) !== JSON.stringify(botFolders(db, id));
    db.run(
      "UPDATE bots SET name=?,role=?,memory=?,provider=?,revision=revision+? WHERE id=?",
      name,
      redact(role),
      redact(memory),
      provider,
      Number(reset),
      id,
    );
    if (!reset) {
      const chat = db.one(
        "SELECT goal_id FROM bot_goals WHERE bot_id=? AND chat_revision=?",
        id,
        previous.revision,
      );
      if (chat) {
        // Public assignments and historical chats retain their saved profiles.
        db.run(
          "UPDATE bot_profiles SET name=?,role=?,memory=? WHERE goal_id=?",
          name,
          redact(role),
          redact(memory),
          chat.goal_id,
        );
        const title = "Bot · " + name;
        db.run(
          "UPDATE goals SET title=?,description=? WHERE id=?",
          title,
          title,
          chat.goal_id,
        );
      }
    }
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
    saveFolders(db, id, provider, folders);
  }
  db.run(
    "INSERT INTO bot_limits VALUES(?,?,?) ON CONFLICT(bot_id) DO UPDATE SET daily_runs=excluded.daily_runs,daily_tokens=excluded.daily_tokens",
    id,
    dailyRuns,
    dailyTokens,
  );
  db.run(
    "INSERT INTO bot_avatars VALUES(?,?) ON CONFLICT(bot_id) DO UPDATE SET avatar=excluded.avatar",
    id,
    avatar,
  );
  if (automatic) db.run("INSERT OR IGNORE INTO routing_bots VALUES(?)", id);
  else db.run("DELETE FROM routing_bots WHERE bot_id=?", id);
  return id;
}

function botUsage(db: Store, id: string) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  return db.must(
    `SELECT coalesce(l.daily_runs,0) dailyRuns,coalesce(l.daily_tokens,0) dailyTokens,
      (SELECT count(*) FROM agent_runs r JOIN bot_goals g ON g.goal_id=r.goal_id
        WHERE g.bot_id=b.id AND r.created>=? AND NOT EXISTS (SELECT 1 FROM bot_blocks WHERE run_id=r.id)) todayRuns,
      (SELECT sum(c.total) FROM agent_runs r JOIN bot_goals g ON g.goal_id=r.goal_id
        JOIN model_calls c ON c.source=r.id WHERE g.bot_id=b.id AND r.created>=?) todayTokens
    FROM bots b LEFT JOIN bot_limits l ON l.bot_id=b.id WHERE b.id=?`,
    midnight.toISOString(),
    midnight.toISOString(),
    id,
  );
}

// Called inside the reservation transaction. Include concurrent reservations,
// counting this new reservation but excluding all previous refusals.
export function checkBotLimit(db: Store, goal: string, run: string) {
  const owner = db.one("SELECT bot_id FROM bot_goals WHERE goal_id=?", goal);
  if (!owner) return;
  const { todayRuns, todayTokens, dailyRuns, dailyTokens } = botUsage(
    db,
    owner.bot_id,
  );
  const reason =
    dailyRuns && todayRuns > dailyRuns
      ? say("Daily Bot run limit reached. No CLI started.")
      : dailyTokens && todayTokens >= dailyTokens
        ? say("Daily Bot token threshold reached. No CLI started.")
        : undefined;
  if (reason) db.run("INSERT INTO bot_blocks VALUES(?)", run);
  return reason;
}

export function botDetail(db: Store, id: string) {
  const bot = db.must("SELECT * FROM custom_bots WHERE id=?", id);
  const messages = db.all(
    `SELECT u.id,u.content,u.created,g.provider,r.id run,coalesce(r.status,u.status) status,
    coalesce((SELECT reason FROM bot_folder_errors WHERE message_id=u.id), (SELECT title FROM raw_events e WHERE e.run_id=r.id AND
      (e.type IN ('run.failed','run.interrupted','system.disconnected') OR
       (e.type='agent.message' AND coalesce(json_extract(e.payload,'$.phase'),'')!='commentary'))
      ORDER BY seq DESC LIMIT 1)) reply
    FROM bot_goals b JOIN goals g ON g.id=b.goal_id JOIN user_messages u ON u.goal_id=g.id
    LEFT JOIN agent_runs r ON r.goal_id=g.id AND r.key=u.id
    WHERE b.bot_id=? AND b.chat_revision IS NOT NULL ORDER BY u.rowid`,
    id,
  );
  return {
    ...bot,
    ...botUsage(db, id),
    folders: botFolders(db, id).map(({ path, writable }) => ({
      path,
      writable,
    })),
    avatar: db.one("SELECT avatar FROM bot_avatars WHERE bot_id=?", id)?.avatar,
    automatic: !!db.one("SELECT 1 FROM routing_bots WHERE bot_id=?", id),
    messages,
  };
}

const message = z
  .object({ key: z.string().uuid(), text: z.string().trim().min(1).max(4000) })
  .strict();
export function messageBot(s: Service, id: string, body: unknown) {
  const { key, text } = message.parse(body);
  const { db } = s;
  return db.tx(() => {
    const bot = db.must("SELECT * FROM custom_bots WHERE id=?", id);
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
    for (const folder of botFolders(db, id)) db.allowed(folder.id);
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
    `SELECT name,role,memory FROM bot_profiles WHERE goal_id=? UNION ALL SELECT name,role,memory FROM bots JOIN bot_goals ON bot_id=bots.id WHERE goal_id=? AND chat_revision IS NOT NULL`,
    goal,
    goal,
  );
  if (!bot || (!bot.role && !bot.memory)) return "";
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

export function routingBots(db: Store) {
  return db.all(
    "SELECT id,name,role FROM custom_bots JOIN routing_bots ON bot_id=id ORDER BY name",
  );
}

export function mentionedBot(db: Store, text: string) {
  const mention = /^@([\p{L}\p{N}_-]+)(?=$|[\s：:,，])/u.exec(text);
  if (!mention) return;
  const bot = db.one("SELECT * FROM bots WHERE name=?", mention[1]);
  if (!bot) {
    if (db.one("SELECT 1 FROM custom_bots"))
      throw new Problem(say("Unknown Bot. Choose a Bot from the list."));
    return;
  }
  const request = text.slice(mention[0].length).replace(/^[\s：:,，]+/u, "");
  if (!request)
    throw new Problem(say("Enter an assignment after the Bot name."));
  if (/^\/daily\b/i.test(request)) {
    const daily = /^\/daily\s+((?:[01]\d|2[0-3]):[0-5]\d)\s+([\s\S]+)$/i.exec(
      request,
    );
    if (!daily)
      throw new Problem(
        say("Use @Bot /daily 09:00 followed by a single task."),
      );
    return { bot, request: daily[2], daily: daily[1] };
  }
  return { bot, request };
}
