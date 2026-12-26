-- A reset is also a history boundary, even when the brief itself was empty.
CREATE TABLE IF NOT EXISTS task_briefs (
  scope TEXT NOT NULL, thread TEXT NOT NULL, version INTEGER NOT NULL,
  fields TEXT NOT NULL, boundary INTEGER NOT NULL, PRIMARY KEY(scope,thread)
);
CREATE TABLE IF NOT EXISTS run_briefs (
  run_id TEXT PRIMARY KEY REFERENCES agent_runs, version INTEGER NOT NULL
);
CREATE VIEW IF NOT EXISTS brief_audiences AS
  SELECT 'bot' scope,id thread,bot_id FROM bot_conversations WHERE state<>'deleted'
  UNION ALL SELECT 'group',t.id,m.bot_id FROM bot_group_threads t JOIN bot_group_members m USING(group_id);
CREATE VIEW IF NOT EXISTS reset_briefs AS SELECT scope,thread FROM task_briefs;
CREATE TRIGGER IF NOT EXISTS clear_task_context INSTEAD OF INSERT ON reset_briefs BEGIN
  INSERT INTO task_briefs VALUES(NEW.scope,NEW.thread,1,'{}',
    coalesce((SELECT max(seq) FROM bot_group_turns WHERE thread_id=NEW.thread),0))
  ON CONFLICT(scope,thread) DO UPDATE SET version=version+1,fields='{}',boundary=excluded.boundary;
END;
CREATE TRIGGER IF NOT EXISTS roster_context AFTER UPDATE OF revision ON bot_groups BEGIN
  INSERT INTO reset_briefs SELECT 'group',id FROM bot_group_threads WHERE group_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS environment_context AFTER UPDATE OF revision ON bots WHEN OLD.revision<>NEW.revision BEGIN
  INSERT INTO reset_briefs SELECT scope,thread FROM brief_audiences WHERE bot_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS access_context AFTER UPDATE OF revision ON bot_capabilities BEGIN
  INSERT INTO reset_briefs SELECT scope,thread FROM brief_audiences WHERE bot_id=NEW.bot_id;
END;
CREATE TRIGGER IF NOT EXISTS first_access_context AFTER INSERT ON bot_capabilities BEGIN
  INSERT INTO reset_briefs SELECT scope,thread FROM brief_audiences WHERE bot_id=NEW.bot_id;
END;
CREATE TRIGGER IF NOT EXISTS directory_context AFTER UPDATE OF enabled,path ON workspaces
WHEN NEW.enabled<>OLD.enabled OR NEW.path<>OLD.path BEGIN
  INSERT INTO reset_briefs SELECT DISTINCT scope,thread FROM brief_audiences JOIN bot_folders USING(bot_id)
    WHERE workspace_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS deleted_brief AFTER UPDATE OF state ON bot_conversations WHEN NEW.state='deleted' BEGIN
  DELETE FROM task_briefs WHERE scope='bot' AND thread=NEW.id;
END;
