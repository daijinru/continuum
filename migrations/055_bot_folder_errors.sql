-- Some development profiles recorded v52 with only the two folder tables.
-- Bot detail reads this table even for chats without a folder or messages.
CREATE TABLE IF NOT EXISTS bot_folder_errors (
  message_id TEXT PRIMARY KEY REFERENCES user_messages,
  reason TEXT NOT NULL
);
