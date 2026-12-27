-- A private composition shortcut. It is never part of a task's instructions.
CREATE TABLE IF NOT EXISTS bot_chat_starters (
  bot_id TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
  example TEXT NOT NULL CHECK(length(example) BETWEEN 1 AND 1000)
);
