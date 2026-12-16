CREATE TABLE IF NOT EXISTS check_retries(
  id TEXT PRIMARY KEY,
  root TEXT NOT NULL REFERENCES team_verifications(root),
  source INTEGER NOT NULL REFERENCES raw_events(seq),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  grant_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('running','passed','failed','blocked','interrupted')),
  title TEXT NOT NULL,
  review TEXT UNIQUE REFERENCES bot_task_reads(task_key),
  reviewed INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_project_retry ON check_retries(workspace_id) WHERE state='running';
CREATE INDEX IF NOT EXISTS retries_by_root ON check_retries(root);
CREATE INDEX IF NOT EXISTS retries_by_grant ON check_retries(grant_id);
