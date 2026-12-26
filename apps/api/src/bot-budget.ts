import { Problem, type Store } from "./db.ts";
import { say } from "./language.ts";

export function saveLimits(
  db: Store,
  id: string,
  runs: number,
  tokens: number,
) {
  db.run(
    "INSERT INTO bot_limits VALUES(?,?,?) ON CONFLICT(bot_id) DO UPDATE SET daily_runs=excluded.daily_runs,daily_tokens=excluded.daily_tokens",
    id,
    runs,
    tokens,
  );
}

// Count reserved work even when the CLI omits usage. Only Main Bot owns the
// separate exec: invocations (chat interpretation, retries, Trending filters).
export function botUsage(db: Store, id: string) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const since = midnight.toISOString();
  return db.must(
    `WITH attempts AS (
    SELECT 0 chat,c.total FROM bot_goals g JOIN agent_runs r ON r.goal_id=g.goal_id
      LEFT JOIN model_calls c ON c.source=r.id
      WHERE g.bot_id=? AND r.created>=? AND NOT EXISTS (SELECT 1 FROM bot_blocks WHERE run_id=r.id)
    UNION ALL
    SELECT 1,total FROM model_calls WHERE source GLOB 'exec:*' AND started>=?
      AND EXISTS(SELECT 1 FROM main_bot WHERE bot_id=?)
  )
  SELECT coalesce(l.daily_runs,0) dailyRuns,coalesce(l.daily_tokens,0) dailyTokens,
    (SELECT count(*) FROM attempts) todayRuns,
    (SELECT count(*) FROM attempts WHERE chat=1) todayChat,
    (SELECT sum(total) FROM attempts) todayTokens
    FROM bots b LEFT JOIN bot_limits l ON l.bot_id=b.id WHERE b.id=?`,
    id,
    since,
    since,
    id,
    id,
  );
}

export function limitReason(db: Store, id: string, reserved: number) {
  const { todayRuns, todayTokens, dailyRuns, dailyTokens } = botUsage(db, id);
  if (dailyRuns && todayRuns - reserved >= dailyRuns)
    return say("Daily Bot run limit reached. No CLI started.");
  if (dailyTokens && todayTokens >= dailyTokens)
    return say("Daily Bot token threshold reached. No CLI started.");
}

// Inside the reservation transaction the current run already has its own row.
export function checkBotLimit(db: Store, goal: string, run: string) {
  const owner = db.one("SELECT bot_id FROM bot_goals WHERE goal_id=?", goal);
  if (!owner) return;
  const reason = limitReason(db, owner.bot_id, 1);
  if (reason) db.run("INSERT INTO bot_blocks VALUES(?)", run);
  return reason;
}

export function checkMainLimit(db: Store) {
  const main = db.one(
    "SELECT bot_id FROM main_bot JOIN bot_limits USING(bot_id) WHERE daily_runs>0 OR daily_tokens>0",
  );
  if (!main) return;
  const reason = limitReason(db, main.bot_id, 0);
  if (reason)
    throw new Problem(
      reason +
        " " +
        say("Review Main Bot settings or wait for the local day to reset."),
      429,
    );
}
