-- Settings belong to the Bot, never to a particular directory or provider.
CREATE TABLE IF NOT EXISTS bot_capabilities (
  bot_id TEXT PRIMARY KEY REFERENCES bots,
  settings TEXT NOT NULL, revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS run_capabilities (
  run_id TEXT PRIMARY KEY REFERENCES agent_runs, revision INTEGER NOT NULL
);
