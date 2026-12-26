-- A rejected receipt can open one revised copy. Never reuse the earlier
-- folder or transfer materials to different members on a retry.
CREATE TABLE IF NOT EXISTS document_revisions (
  receipt TEXT PRIMARY KEY REFERENCES main_messages(id),
  source TEXT NOT NULL REFERENCES document_workspaces(message),
  author TEXT NOT NULL REFERENCES agent_runs(id),
  reviewer TEXT NOT NULL REFERENCES agent_runs(id),
  revision TEXT UNIQUE REFERENCES main_messages(id),
  instruction TEXT,
  CHECK ((revision IS NULL) = (instruction IS NULL))
);
