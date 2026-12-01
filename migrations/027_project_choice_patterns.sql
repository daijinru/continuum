CREATE TABLE project_choice_patterns (
  subject TEXT NOT NULL COLLATE NOCASE,
  cue TEXT NOT NULL COLLATE NOCASE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  selections INTEGER NOT NULL CHECK (selections BETWEEN 0 AND 3),
  last_choice TEXT NOT NULL,
  proposal TEXT UNIQUE REFERENCES chat_memory_requests(message_id),
  PRIMARY KEY (subject, cue, workspace_id)
);
