CREATE TABLE chat_memory(
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  kind TEXT CHECK(kind IN ('project','fact','preference')),
  subject TEXT, cue TEXT, value TEXT,
  source_message TEXT REFERENCES main_messages(id),
  updated TEXT NOT NULL
);
