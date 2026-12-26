-- Pin the opt-in to the exact file submission even after a restart.
CREATE TABLE IF NOT EXISTS document_workspaces (
  message TEXT PRIMARY KEY REFERENCES assignment_documents(message_id),
  workspace TEXT NOT NULL UNIQUE REFERENCES workspaces(id)
);
