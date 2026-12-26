CREATE TABLE IF NOT EXISTS private_reviews (
  root TEXT PRIMARY KEY REFERENCES bot_tasks(goal_id), thread TEXT NOT NULL REFERENCES bot_conversations,
  message TEXT NOT NULL UNIQUE REFERENCES user_messages, reviewers TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS review_answers (
  message TEXT PRIMARY KEY REFERENCES user_messages, task_key TEXT NOT NULL REFERENCES bot_tasks,
  source_run TEXT UNIQUE NOT NULL REFERENCES agent_runs
);
CREATE INDEX IF NOT EXISTS review_task_answers ON review_answers(task_key);

-- Keep one task and one dependency graph. Only the member who asked resumes.
DROP VIEW IF EXISTS team_dispatch;
CREATE VIEW team_dispatch AS
  SELECT t.*,coalesce((SELECT message FROM review_answers WHERE task_key=t.task_key
      ORDER BY rowid DESC LIMIT 1),x.recovery,t.task_key) dispatch_key,x.source_run interrupted_run
  FROM bot_tasks t LEFT JOIN team_recoveries x ON x.task_key=t.task_key;
DROP VIEW IF EXISTS public_goals;
CREATE VIEW public_goals AS SELECT * FROM goals g WHERE NOT EXISTS (
  SELECT 1 FROM bot_goals b WHERE b.goal_id=g.id AND b.chat_revision IS NOT NULL
) AND NOT EXISTS (SELECT 1 FROM bot_tasks t WHERE t.goal_id=g.id AND t.root<>g.id)
  AND NOT EXISTS (SELECT 1 FROM private_reviews WHERE root=g.id);

CREATE TRIGGER IF NOT EXISTS review_started AFTER INSERT ON agent_runs BEGIN
  UPDATE bot_chat_rows SET version=(SELECT max(version)+1 FROM bot_chat_rows) WHERE message_id=(
    SELECT v.message FROM bot_tasks t JOIN private_reviews v USING(root) WHERE t.goal_id=NEW.goal_id);
END;
CREATE TRIGGER IF NOT EXISTS review_changed AFTER UPDATE OF status ON agent_runs WHEN NEW.status<>OLD.status BEGIN
  UPDATE bot_chat_rows SET version=(SELECT max(version)+1 FROM bot_chat_rows) WHERE message_id=(
    SELECT v.message FROM bot_tasks t JOIN private_reviews v USING(root) WHERE t.goal_id=NEW.goal_id);
END;
