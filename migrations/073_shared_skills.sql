CREATE TABLE IF NOT EXISTS shared_skills (
  id TEXT PRIMARY KEY, revision INTEGER NOT NULL,
  name TEXT NOT NULL, instructions TEXT NOT NULL
);
