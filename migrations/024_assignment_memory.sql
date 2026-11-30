CREATE TABLE assignment_memory(
  goal_id TEXT NOT NULL REFERENCES goals(id),
  memory_id TEXT NOT NULL REFERENCES chat_memory(id),
  version INTEGER NOT NULL,
  PRIMARY KEY(goal_id,memory_id)
);
CREATE INDEX chat_memory_subject ON chat_memory(subject) WHERE kind IS NOT NULL;
