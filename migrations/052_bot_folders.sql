CREATE TABLE IF NOT EXISTS bot_folders (
  bot_id TEXT NOT NULL REFERENCES bots,
  position INTEGER NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces,
  writable INTEGER NOT NULL CHECK(writable IN (0,1)),
  PRIMARY KEY(bot_id, position),
  UNIQUE(bot_id, workspace_id)
);
CREATE TABLE IF NOT EXISTS bot_goal_folders (
  goal_id TEXT PRIMARY KEY REFERENCES bot_goals,
  folders TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_folder_errors (
  message_id TEXT PRIMARY KEY REFERENCES user_messages,
  reason TEXT NOT NULL
);
