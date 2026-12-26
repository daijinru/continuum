import { z } from "zod";
import {
  preferences,
  preferenceKind,
  preferenceLabels,
  type Preference,
} from "../../../packages/contracts/src/bots.ts";
import { now, Problem, type Store } from "./db.ts";
import { say } from "./language.ts";

// Match a complete, durable statement. Never store an arbitrary fragment of chat
// (including credentials, pasted documents, quoted instructions or tool output).
const rules: Record<Preference, RegExp> = {
  zh: /^(?:(?:请)?(?:改)?用中文(?:回答|回复|交流)|中文(?:回答|回复)|(?:reply|respond|answer) in chinese)$/iu,
  en: /^(?:(?:请)?(?:改)?用英(?:文|语)(?:回答|回复|交流)|英(?:文|语)(?:回答|回复)|(?:reply|respond|answer) in english)$/iu,
  concise:
    /^(?:简洁(?:回答|回复)|(?:回复|回答)(?:请)?简(?:短|洁)(?:一点|些)?|简短的?回复|(?:keep (?:your )?replies|be) (?:short|concise)|short (?:answers|replies))$/iu,
  detailed:
    /^(?:详细(?:回答|回复|说明)|(?:回复|回答)详细(?:一点|些)?|详细的?回复|(?:give )?detailed (?:answers|replies))$/iu,
  conclusion:
    /^(?:先(?:给|说|写)(?:出)?结论|(?:start|lead) with (?:the )?conclusion)$/iu,
  evidence:
    /^(?:先(?:给|说|写|列)(?:出)?依据|(?:start|lead) with (?:the )?evidence)$/iu,
  table:
    /^(?:(?:请)?(?:改)?用表格(?:整理|展示|呈现|回复|回答)|(?:use )?tables)$/iu,
  bullets:
    /^(?:(?:请)?(?:改)?用列表(?:整理|展示|呈现|回复|回答)|分点(?:回答|回复)|(?:use )?bullet points)$/iu,
};

function preference(text: string) {
  const statement = text.trim().replace(/[.!。！]$/u, "");
  const m =
    /^(?:(?:请)?记住[，,:： ]*)?(?:(?:我(?:更)?(?:偏好|喜欢|希望)|以后|今后|往后|从现在开始)[，,:： ]*(?:都)?(?:请)?|(?:请)?记住[，,:： ]*|(?:from now on[ ,]+|always |i prefer |please remember (?:to )?))(.*)$/iu.exec(
      statement,
    );
  if (!m) return;
  return (Object.keys(rules) as Preference[]).find((key) =>
    rules[key].test(m[1]),
  );
}

export function retirePrivateThreads(db: Store, bot: string) {
  // Retire the old CLI threads without losing each topic's confirmed record.
  db.run(
    `INSERT INTO task_briefs(scope,thread,version,fields,boundary)
    SELECT 'bot',id,1,'{}',0 FROM bot_conversations WHERE bot_id=? AND state<>'deleted'
    ON CONFLICT(scope,thread) DO UPDATE SET version=version+1`,
    bot,
  );
}

export function learning(db: Store, bot: string) {
  const state = db.one(
    "SELECT enabled,version FROM bot_learning WHERE bot_id=?",
    bot,
  );
  return {
    enabled: !!state?.enabled,
    version: state?.version ?? 0,
    facts: state
      ? db
          .all(
            `SELECT f.preference,f.learned,f.edited,h.message_id message,h.seq,
      CASE WHEN c.state<>'deleted' THEN c.id END thread
      FROM bot_preferences f JOIN bot_chat_rows h ON h.seq=f.seq
      JOIN bot_conversations c ON c.id=h.chat_id AND c.bot_id=f.bot_id
      WHERE f.bot_id=? ORDER BY f.learned DESC,h.seq DESC`,
            bot,
          )
          .map((f) => ({ ...f, edited: !!f.edited }))
      : [],
  };
}

const change = z.union([
  z.object({ enabled: z.boolean(), version: z.number().int() }).strict(),
  z
    .object({
      current: z.enum(preferences),
      replace: z.enum(preferences).nullable(),
      version: z.number().int(),
    })
    .strict(),
]);
const stale = () =>
  new Problem(say("Preferences changed. Reopen Bot settings."), 409);
export function changeLearning(db: Store, bot: string, body: unknown) {
  const action = change.parse(body);
  return db.tx(() => {
    db.must("SELECT id FROM custom_bots WHERE id=?", bot);
    const prior = learning(db, bot);
    if (prior.version !== action.version) throw stale();
    if ("current" in action) {
      const kind = preferenceKind(action.current);
      if (action.replace && preferenceKind(action.replace) !== kind)
        throw stale();
      const result = action.replace
        ? db.run(
            "UPDATE bot_preferences SET preference=?,edited=1 WHERE bot_id=? AND preference=?",
            action.replace,
            bot,
            action.current,
          )
        : db.run(
            "DELETE FROM bot_preferences WHERE bot_id=? AND preference=?",
            bot,
            action.current,
          );
      if (!result.changes) throw stale();
    }
    // A user decision takes priority over any still-queued earlier messages.
    db.run(
      `INSERT INTO bot_learning VALUES(?,?,1,(SELECT coalesce(max(seq),0) FROM bot_chat_rows))
      ON CONFLICT(bot_id) DO UPDATE SET version=version+1,enabled=excluded.enabled,boundary=excluded.boundary`,
      bot,
      +("enabled" in action ? action.enabled : prior.enabled),
    );
    if (prior.facts.length) retirePrivateThreads(db, bot);
    return bot;
  });
}

export function learnPreference(db: Store, goal: string, key: string) {
  const row = db.one(
    `SELECT m.content,h.seq,l.bot_id FROM user_messages m
    JOIN bot_chat_rows h ON h.message_id=m.id
    JOIN bot_conversation_goals g ON g.goal_id=m.goal_id AND g.conversation_id=h.chat_id
    JOIN bot_conversations c ON c.id=h.chat_id AND c.state='active'
    JOIN bot_learning l ON l.bot_id=c.bot_id AND l.enabled=1 AND h.seq>l.boundary
    WHERE m.id=? AND m.goal_id=?
    AND ((m.scope IN ('goal','steer') AND m.status='dispatching') OR (m.scope='steer' AND m.status IN ('steered','claude_included','claude_continued')))
    AND NOT EXISTS(SELECT 1 FROM routine_runs WHERE message=m.id)`,
    key,
    goal,
  );
  if (!row) return;
  const found = preference(row.content);
  if (!found) return;
  const kind = preferenceKind(found);
  const previous = db.one(
    "SELECT preference,seq FROM bot_preferences WHERE bot_id=? AND kind=?",
    row.bot_id,
    kind,
  );
  if (previous && previous.seq >= row.seq) return;
  db.run(
    `INSERT INTO bot_preferences VALUES(?,?,?,?,?,0)
    ON CONFLICT(bot_id,kind) DO UPDATE SET preference=excluded.preference,seq=excluded.seq,learned=excluded.learned,edited=0`,
    row.bot_id,
    kind,
    found,
    row.seq,
    now(),
  );
  db.run(
    "UPDATE bot_learning SET version=version+1 WHERE bot_id=?",
    row.bot_id,
  );
  if (previous && previous.preference !== found) {
    retirePrivateThreads(db, row.bot_id);
    return true;
  }
}

export function learnedInstruction(db: Store, bot: string) {
  const facts = db.all(
    `SELECT preference FROM bot_preferences JOIN bot_learning USING(bot_id)
    WHERE bot_id=? AND enabled=1 ORDER BY kind`,
    bot,
  );
  return facts.length
    ? "\n仅限本 Bot 私聊的表达偏好，本轮要求优先，禁止转交：" +
        facts
          .map((f) => preferenceLabels[f.preference as Preference])
          .join("、")
    : "";
}
