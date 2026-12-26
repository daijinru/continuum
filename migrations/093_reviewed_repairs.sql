-- The original delivery remains addressable by message ID. Only the two
-- pinned members may use this single repair and its dependent recheck.
CREATE TABLE IF NOT EXISTS reviewed_repairs (
  root TEXT PRIMARY KEY REFERENCES bot_tasks(goal_id),
  owner TEXT UNIQUE NOT NULL REFERENCES agent_runs(id),
  reviewer TEXT UNIQUE NOT NULL REFERENCES agent_runs(id),
  retained TEXT NOT NULL,
  recheck TEXT UNIQUE REFERENCES user_messages(id)
);
