-- Only keep pointers to eligible user messages. An extraction is claimed once,
-- even if a crash or provider timeout loses its result.
CREATE TABLE IF NOT EXISTS bot_study (
  bot_id TEXT PRIMARY KEY REFERENCES bots, enabled INTEGER NOT NULL,
  version TEXT NOT NULL, boundary INTEGER NOT NULL, failed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS study_inputs (
  seq INTEGER PRIMARY KEY REFERENCES bot_chat_rows, bot_id TEXT NOT NULL REFERENCES bot_study ON DELETE CASCADE,
  scope TEXT NOT NULL, pending INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS pending_study ON study_inputs(pending,seq);
CREATE INDEX IF NOT EXISTS scoped_study ON study_inputs(bot_id,scope,seq);
CREATE TABLE IF NOT EXISTS bot_insights (
  id TEXT PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES bot_study ON DELETE CASCADE,
  scope TEXT NOT NULL, kind TEXT NOT NULL, topic TEXT NOT NULL, summary TEXT NOT NULL,
  latest INTEGER NOT NULL REFERENCES bot_chat_rows, prior INTEGER REFERENCES bot_chat_rows,
  learned TEXT NOT NULL, edited INTEGER NOT NULL DEFAULT 0,
  UNIQUE(bot_id,scope,kind,topic)
);

-- Changing the project or its grants ends consent for this scope.
CREATE TRIGGER IF NOT EXISTS retire_bot_study AFTER UPDATE OF revision ON bots
WHEN OLD.revision<>NEW.revision BEGIN
  DELETE FROM bot_study WHERE bot_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS retire_workspace_study AFTER UPDATE OF path,enabled ON workspaces
WHEN OLD.path<>NEW.path OR OLD.enabled<>NEW.enabled BEGIN
  DELETE FROM bot_study WHERE bot_id IN (SELECT bot_id FROM bot_folders WHERE workspace_id=NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS retire_capability_study AFTER UPDATE OF revision ON bot_capabilities
WHEN OLD.revision<>NEW.revision BEGIN
  DELETE FROM bot_study WHERE bot_id=NEW.bot_id;
END;
CREATE TRIGGER IF NOT EXISTS retire_first_study AFTER INSERT ON bot_capabilities BEGIN
  DELETE FROM bot_study WHERE bot_id=NEW.bot_id;
END;
