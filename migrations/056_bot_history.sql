-- A stable position for paging and a separate cursor for in-place changes.
-- Only the latest version of each turn needs to be retained.
CREATE TABLE IF NOT EXISTS bot_chat_rows (
  seq INTEGER PRIMARY KEY,
  message_id TEXT NOT NULL UNIQUE REFERENCES user_messages(id),
  chat_id TEXT NOT NULL,
  version INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS bot_history ON bot_chat_rows(chat_id,seq);
CREATE INDEX IF NOT EXISTS bot_changes ON bot_chat_rows(chat_id,version);
CREATE INDEX IF NOT EXISTS bot_version ON bot_chat_rows(version);
CREATE INDEX IF NOT EXISTS runs_by_goal_date ON agent_runs(goal_id,created);
INSERT OR IGNORE INTO bot_chat_rows(message_id,chat_id,version)
  SELECT u.id,b.bot_id,u.rowid FROM user_messages u JOIN bot_goals b ON b.goal_id=u.goal_id
  WHERE b.chat_revision IS NOT NULL ORDER BY u.rowid;

CREATE TRIGGER IF NOT EXISTS bot_message_added AFTER INSERT ON user_messages BEGIN
  INSERT INTO bot_chat_rows(message_id,chat_id,version)
    SELECT NEW.id,bot_id,(SELECT coalesce(max(version),0)+1 FROM bot_chat_rows)
    FROM bot_goals WHERE goal_id=NEW.goal_id AND chat_revision IS NOT NULL;
END;
CREATE TRIGGER IF NOT EXISTS bot_message_updated AFTER UPDATE OF status,run_id ON user_messages BEGIN
  UPDATE bot_chat_rows SET version=(SELECT max(version)+1 FROM bot_chat_rows) WHERE message_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS bot_run_added AFTER INSERT ON agent_runs BEGIN
  UPDATE bot_chat_rows SET version=(SELECT max(version)+1 FROM bot_chat_rows) WHERE message_id=NEW.key;
END;
CREATE TRIGGER IF NOT EXISTS bot_run_updated AFTER UPDATE OF status ON agent_runs WHEN OLD.status<>NEW.status BEGIN
  UPDATE bot_chat_rows SET version=(SELECT max(version)+1 FROM bot_chat_rows) WHERE message_id=NEW.key;
END;
CREATE TRIGGER IF NOT EXISTS bot_reply_added AFTER INSERT ON raw_events
WHEN NEW.type IN ('run.failed','run.interrupted','system.disconnected','agent.message') BEGIN
  UPDATE bot_chat_rows SET version=(SELECT max(version)+1 FROM bot_chat_rows)
    WHERE message_id=(SELECT key FROM agent_runs WHERE id=NEW.run_id);
END;
