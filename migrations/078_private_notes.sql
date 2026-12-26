-- Legacy bot memory stays on bots and on previously accepted assignment profiles.
CREATE TABLE IF NOT EXISTS bot_private_notes (
  bot_id TEXT PRIMARY KEY REFERENCES bots, note TEXT NOT NULL, version INTEGER NOT NULL
);
