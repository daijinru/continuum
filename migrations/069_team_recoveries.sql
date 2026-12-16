-- One continuation per automatic assignment. The original task owns its
-- budget, permissions, stage and independent verification role throughout.
CREATE TABLE IF NOT EXISTS team_recoveries (
  root TEXT PRIMARY KEY REFERENCES bot_team_briefs(root),
  task_key TEXT NOT NULL UNIQUE REFERENCES bot_task_reads(task_key),
  source_run TEXT NOT NULL UNIQUE REFERENCES agent_runs(id),
  recovery TEXT NOT NULL UNIQUE REFERENCES user_messages(id)
);
CREATE VIEW IF NOT EXISTS team_dispatch AS
  SELECT t.*,coalesce(x.recovery,t.task_key) dispatch_key,x.source_run interrupted_run
  FROM bot_tasks t LEFT JOIN team_recoveries x ON x.task_key=t.task_key;
