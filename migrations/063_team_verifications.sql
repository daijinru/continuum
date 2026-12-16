-- Snapshot the review assignment. Never reinterpret historical deliveries.
CREATE TABLE IF NOT EXISTS team_verifications (
  root TEXT PRIMARY KEY REFERENCES bot_team_briefs(root),
  developer TEXT REFERENCES bot_tasks(task_key),
  reviewer TEXT REFERENCES bot_task_reads(task_key),
  state TEXT CHECK(state IN ('passed','failed','blocked','missing')),
  reason TEXT
);
