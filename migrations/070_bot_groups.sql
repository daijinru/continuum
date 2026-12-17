CREATE TABLE IF NOT EXISTS bot_groups (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, revision INTEGER NOT NULL, updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_group_members (
  group_id TEXT REFERENCES bot_groups, bot_id TEXT REFERENCES bots,
  PRIMARY KEY(group_id,bot_id)
);
CREATE TABLE IF NOT EXISTS bot_group_threads (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES bot_groups, title TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS group_threads ON bot_group_threads(group_id,updated);
CREATE TABLE IF NOT EXISTS bot_group_turns (
  seq INTEGER PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, id TEXT NOT NULL UNIQUE, thread_id TEXT NOT NULL REFERENCES bot_group_threads,
  revision INTEGER NOT NULL, content TEXT NOT NULL, created TEXT NOT NULL, root TEXT UNIQUE REFERENCES goals, answer TEXT
);
CREATE INDEX IF NOT EXISTS group_history ON bot_group_turns(thread_id,seq);
-- Keep completion markers available to the existing scheduler without publishing group text in Main chat.
CREATE TABLE IF NOT EXISTS bot_group_receipts (
  origin TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL
);
CREATE VIEW IF NOT EXISTS team_receipts AS
  SELECT origin,kind,body FROM main_messages
  UNION ALL SELECT origin,kind,body FROM bot_group_receipts;
CREATE TRIGGER IF NOT EXISTS move_team_receipt INSTEAD OF UPDATE OF origin ON team_receipts
BEGIN
  UPDATE main_messages SET origin=NEW.origin WHERE origin=OLD.origin;
  UPDATE bot_group_receipts SET origin=NEW.origin WHERE origin=OLD.origin;
END;
CREATE INDEX IF NOT EXISTS group_versions ON bot_group_turns(thread_id,version);
CREATE TRIGGER IF NOT EXISTS new_group_turn AFTER INSERT ON bot_group_turns
BEGIN
  UPDATE bot_group_turns SET version=(SELECT max(version)+1 FROM bot_group_turns WHERE thread_id=NEW.thread_id) WHERE id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS group_delivery AFTER INSERT ON bot_group_receipts
BEGIN
  UPDATE bot_group_turns SET version=(SELECT max(version)+1 FROM bot_group_turns t WHERE t.thread_id=bot_group_turns.thread_id)
  WHERE root=substr(NEW.origin,6);
END;
CREATE TRIGGER IF NOT EXISTS reopen_group_turn AFTER UPDATE OF origin ON bot_group_receipts
BEGIN
  UPDATE bot_group_turns SET version=(SELECT max(version)+1 FROM bot_group_turns t WHERE t.thread_id=bot_group_turns.thread_id)
  WHERE root=substr(OLD.origin,6);
END;
CREATE TRIGGER IF NOT EXISTS group_step_start AFTER INSERT ON agent_runs
BEGIN
  UPDATE bot_group_turns SET version=(SELECT max(version)+1 FROM bot_group_turns t WHERE t.thread_id=bot_group_turns.thread_id)
  WHERE root=(SELECT root FROM bot_tasks WHERE goal_id=NEW.goal_id);
END;
CREATE TRIGGER IF NOT EXISTS group_step_status AFTER UPDATE OF status ON agent_runs WHEN OLD.status<>NEW.status
BEGIN
  UPDATE bot_group_turns SET version=(SELECT max(version)+1 FROM bot_group_turns t WHERE t.thread_id=bot_group_turns.thread_id)
  WHERE root=(SELECT root FROM bot_tasks WHERE goal_id=NEW.goal_id);
END;
