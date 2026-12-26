-- Future private turns only. Persist a fixed choice and provenance, never a copy of the message.
CREATE TABLE IF NOT EXISTS bot_learning (
  bot_id TEXT PRIMARY KEY REFERENCES bots, enabled INTEGER NOT NULL,
  version INTEGER NOT NULL, boundary INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_preferences (
  bot_id TEXT NOT NULL REFERENCES bot_learning, kind TEXT NOT NULL,
  preference TEXT NOT NULL, seq INTEGER NOT NULL REFERENCES bot_chat_rows,
  learned TEXT NOT NULL, edited INTEGER NOT NULL,
  PRIMARY KEY(bot_id,kind)
);
