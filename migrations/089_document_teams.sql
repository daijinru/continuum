-- The allowed member list is part of the original send key, including on retry.
CREATE TABLE IF NOT EXISTS document_teams (
  message TEXT PRIMARY KEY REFERENCES assignment_documents(message_id),
  candidates TEXT NOT NULL
);
