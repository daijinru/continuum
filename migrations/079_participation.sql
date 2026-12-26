CREATE TABLE IF NOT EXISTS group_participation (
  bot_id TEXT PRIMARY KEY REFERENCES bots, topics TEXT NOT NULL, follow INTEGER NOT NULL,
  revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_decisions (
  turn TEXT PRIMARY KEY REFERENCES bot_group_turns(id), reason TEXT NOT NULL,
  permission INTEGER
);
