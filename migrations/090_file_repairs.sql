-- A receipt can authorize one explicit follow-up. No document content is copied.
CREATE TABLE IF NOT EXISTS file_repairs (
  origin TEXT PRIMARY KEY REFERENCES delivery_checks(origin),
  owner TEXT NOT NULL REFERENCES agent_runs(id),
  workspace TEXT NOT NULL REFERENCES workspaces(id),
  folder TEXT NOT NULL,
  gaps TEXT NOT NULL,
  material TEXT NOT NULL,
  message TEXT UNIQUE REFERENCES user_messages(id)
);
