CREATE TABLE IF NOT EXISTS bot_watches (
  bot_id TEXT PRIMARY KEY REFERENCES bots, thread TEXT NOT NULL REFERENCES bot_conversations,
  version TEXT NOT NULL, language TEXT NOT NULL, connection TEXT REFERENCES connector_connections,
  workspace TEXT REFERENCES workspaces, file TEXT NOT NULL, daily INTEGER NOT NULL,
  quiet_start INTEGER NOT NULL, quiet_end INTEGER NOT NULL, since TEXT NOT NULL,
  cursor INTEGER NOT NULL, fingerprint TEXT, unavailable INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bot_updates (
  message TEXT PRIMARY KEY REFERENCES user_messages, bot_id TEXT NOT NULL REFERENCES bots,
  version TEXT NOT NULL, body TEXT NOT NULL, sent TEXT NOT NULL, day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS update_frequency ON bot_updates(bot_id,day,sent);

-- A new grant or restored conversation requires a new baseline and consent.
CREATE TRIGGER IF NOT EXISTS stop_archived_watch AFTER UPDATE OF state ON bot_conversations
WHEN NEW.state<>'active' BEGIN DELETE FROM bot_watches WHERE thread=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS stop_changed_watch AFTER UPDATE OF revision ON bots
WHEN OLD.revision<>NEW.revision BEGIN DELETE FROM bot_watches WHERE bot_id=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS stop_workspace_watch AFTER UPDATE OF path,enabled ON workspaces
WHEN OLD.path<>NEW.path OR OLD.enabled<>NEW.enabled BEGIN
  DELETE FROM bot_watches WHERE workspace=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS stop_connection_watch AFTER UPDATE OF state ON connector_connections
WHEN NEW.state IN ('access','disconnecting','disconnected') BEGIN
  DELETE FROM bot_watches WHERE connection=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS stop_permission_watch AFTER UPDATE OF revision ON bot_capabilities
WHEN OLD.revision<>NEW.revision BEGIN DELETE FROM bot_watches WHERE bot_id=NEW.bot_id; END;
CREATE TRIGGER IF NOT EXISTS stop_first_watch AFTER INSERT ON bot_capabilities BEGIN
  DELETE FROM bot_watches WHERE bot_id=NEW.bot_id;
END;
