CREATE TABLE IF NOT EXISTS bot_tasks (
  task_key TEXT PRIMARY KEY,
  root TEXT NOT NULL REFERENCES goals,
  goal_id TEXT UNIQUE NOT NULL REFERENCES bot_goals,
  stage INTEGER NOT NULL, position INTEGER NOT NULL,
  UNIQUE(root,position)
);
DROP VIEW public_goals;
CREATE VIEW public_goals AS SELECT * FROM goals g WHERE NOT EXISTS (
  SELECT 1 FROM bot_goals b WHERE b.goal_id=g.id AND b.chat_revision IS NOT NULL
) AND NOT EXISTS (SELECT 1 FROM bot_tasks t WHERE t.goal_id=g.id AND t.root<>g.id);
CREATE TRIGGER IF NOT EXISTS bot_task_state AFTER UPDATE OF state ON goals
WHEN NEW.state<>OLD.state
BEGIN
  UPDATE goals SET state=NEW.state,updated=NEW.updated WHERE id IN
    (SELECT goal_id FROM bot_tasks WHERE root=NEW.id AND goal_id<>NEW.id);
END;
