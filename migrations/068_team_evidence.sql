-- A single read-only evidence round is funded by two original team members.
CREATE TABLE IF NOT EXISTS team_evidence (
  root TEXT PRIMARY KEY REFERENCES bot_team_briefs(root),
  contributor TEXT NOT NULL REFERENCES bot_tasks(task_key),
  requester TEXT NOT NULL REFERENCES bot_task_reads(task_key),
  supply TEXT NOT NULL UNIQUE REFERENCES bot_task_reads(task_key),
  verify TEXT NOT NULL UNIQUE REFERENCES bot_task_reads(task_key),
  gap TEXT NOT NULL
);
