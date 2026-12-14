CREATE TABLE IF NOT EXISTS bot_limits (
  bot_id TEXT PRIMARY KEY REFERENCES bots,
  daily_runs INTEGER NOT NULL CHECK(daily_runs>=0),
  daily_tokens INTEGER NOT NULL CHECK(daily_tokens>=0)
);
CREATE TABLE IF NOT EXISTS bot_blocks (
  run_id TEXT PRIMARY KEY REFERENCES agent_runs
);
CREATE TABLE IF NOT EXISTS subscription_bots (
  subscription_id TEXT PRIMARY KEY REFERENCES connector_subscriptions ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots
);
