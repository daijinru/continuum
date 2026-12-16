-- One transaction reserves both tasks. A restart cannot issue another round.
CREATE TABLE IF NOT EXISTS team_corrections (
  root TEXT PRIMARY KEY REFERENCES team_verifications(root),
  repair TEXT UNIQUE NOT NULL REFERENCES bot_tasks(task_key),
  recheck TEXT UNIQUE NOT NULL REFERENCES bot_task_reads(task_key)
);
