CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  name TEXT UNIQUE COLLATE NOCASE NOT NULL,
  role TEXT NOT NULL,
  memory TEXT NOT NULL,
  provider TEXT NOT NULL REFERENCES agent_connections,
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS bot_goals (
  goal_id TEXT PRIMARY KEY REFERENCES goals,
  bot_id TEXT NOT NULL REFERENCES bots,
  chat_revision INTEGER,
  UNIQUE(bot_id,chat_revision)
);
CREATE VIEW IF NOT EXISTS public_goals AS SELECT * FROM goals g WHERE NOT EXISTS (
  SELECT 1 FROM bot_goals b WHERE b.goal_id=g.id AND b.chat_revision IS NOT NULL
);
