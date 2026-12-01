CREATE TABLE memory_project_questions(
  message_id TEXT PRIMARY KEY REFERENCES main_messages(id),
  subject TEXT NOT NULL,
  cue TEXT NOT NULL,
  previous_memory TEXT REFERENCES chat_memory(id),
  previous_version INTEGER NOT NULL,
  resolved_by TEXT REFERENCES main_messages(id)
);
