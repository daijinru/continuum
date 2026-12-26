CREATE TABLE IF NOT EXISTS bot_routines (
  id TEXT PRIMARY KEY, thread TEXT NOT NULL REFERENCES bot_conversations,
  instruction TEXT NOT NULL, weekday INTEGER NOT NULL, clock TEXT NOT NULL, zone TEXT NOT NULL,
  destination TEXT NOT NULL, changes_only INTEGER NOT NULL, paused INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1, next_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS routine_due ON bot_routines(paused,next_at);
CREATE TABLE IF NOT EXISTS routine_runs (
  message TEXT PRIMARY KEY, routine TEXT NOT NULL REFERENCES bot_routines, slot TEXT NOT NULL,
  source TEXT NOT NULL, zone TEXT NOT NULL, destination TEXT NOT NULL, changes_only INTEGER NOT NULL,
  created TEXT NOT NULL, outcome TEXT NOT NULL DEFAULT 'pending', summary TEXT,
  UNIQUE(routine,slot)
);
CREATE UNIQUE INDEX IF NOT EXISTS routine_live ON routine_runs(routine) WHERE outcome='pending';

-- The ordinary private queue serializes execution. Only publish the message after
-- the result is known so a quiet check never flashes a message or unread badge.
DROP TRIGGER IF EXISTS bot_message_added;
CREATE TRIGGER bot_message_added AFTER INSERT ON user_messages
WHEN NOT EXISTS(SELECT 1 FROM routine_runs WHERE message=NEW.id)
BEGIN
  INSERT INTO bot_chat_rows(message_id,chat_id,version)
    SELECT NEW.id,conversation_id,(SELECT coalesce(max(version),0)+1 FROM bot_chat_rows)
    FROM bot_conversation_goals WHERE goal_id=NEW.goal_id;
  UPDATE bot_conversations SET updated=NEW.created,
    title=CASE WHEN title='' THEN substr(NEW.content,1,48) ELSE title END
    WHERE id=(SELECT conversation_id FROM bot_conversation_goals WHERE goal_id=NEW.goal_id);
END;

-- Never re-arm a schedule silently after a conversation or grant changes.
CREATE TRIGGER IF NOT EXISTS pause_chat_routines AFTER UPDATE OF state ON bot_conversations WHEN NEW.state<>'active' BEGIN
  UPDATE bot_routines SET paused=1,revision=revision+1 WHERE thread=NEW.id AND paused=0;
END;
CREATE TRIGGER IF NOT EXISTS pause_changed_routines AFTER UPDATE OF revision ON bots WHEN OLD.revision<>NEW.revision BEGIN
  UPDATE bot_routines SET paused=1,revision=revision+1 WHERE paused=0 AND thread IN
    (SELECT id FROM bot_conversations WHERE bot_id=NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS pause_capability_routines AFTER UPDATE OF revision ON bot_capabilities BEGIN
  UPDATE bot_routines SET paused=1,revision=revision+1 WHERE paused=0 AND thread IN
    (SELECT id FROM bot_conversations WHERE bot_id=NEW.bot_id);
END;
CREATE TRIGGER IF NOT EXISTS pause_first_capability_routines AFTER INSERT ON bot_capabilities BEGIN
  UPDATE bot_routines SET paused=1,revision=revision+1 WHERE paused=0 AND thread IN
    (SELECT id FROM bot_conversations WHERE bot_id=NEW.bot_id);
END;
CREATE TRIGGER IF NOT EXISTS pause_workspace_routines AFTER UPDATE OF path,enabled ON workspaces
WHEN NEW.path<>OLD.path OR NEW.enabled<>OLD.enabled BEGIN
  UPDATE bot_routines SET paused=1,revision=revision+1 WHERE paused=0 AND thread IN
    (SELECT c.id FROM bot_conversations c JOIN bot_folders f USING(bot_id) WHERE f.workspace_id=NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS stop_pending_routines AFTER UPDATE OF revision ON bot_routines BEGIN
  UPDATE user_messages SET status='withdrawn' WHERE status IN ('queued','dispatching')
    AND NOT EXISTS(SELECT 1 FROM agent_runs WHERE key=user_messages.id AND goal_id=user_messages.goal_id) AND id IN
    (SELECT message FROM routine_runs WHERE routine=NEW.id AND outcome='pending');
  UPDATE routine_runs SET outcome='cancelled' WHERE routine=NEW.id AND outcome='pending'
    AND message IN (SELECT id FROM user_messages WHERE status='withdrawn');
END;
