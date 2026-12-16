-- Replacing or revoking a permission never weakens an existing delivery gate.
CREATE TABLE IF NOT EXISTS project_checks (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
  id TEXT NOT NULL UNIQUE,
  directory TEXT NOT NULL,
  argv TEXT NOT NULL,
  desktop INTEGER NOT NULL DEFAULT 0 CHECK(desktop IN (0,1)),
  once_only INTEGER NOT NULL DEFAULT 0 CHECK(once_only IN (0,1))
);
CREATE TABLE IF NOT EXISTS team_checks (
  root TEXT PRIMARY KEY REFERENCES team_verifications(root),
  check_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS team_checks_by_grant ON team_checks(check_id);
