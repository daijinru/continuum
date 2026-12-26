-- Fingerprints of up to four user-selected source files before development.
-- Do not retain source content or grant access to any additional workspace.
CREATE TABLE IF NOT EXISTS project_comparisons (
  root TEXT PRIMARY KEY REFERENCES team_verifications(root),
  workspace TEXT NOT NULL REFERENCES workspaces(id),
  folder_stamp TEXT NOT NULL,
  files TEXT NOT NULL,
  omitted INTEGER NOT NULL
);
