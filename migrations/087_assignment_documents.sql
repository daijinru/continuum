-- Store only the bounded, masked text. Do not expand the original user request.
CREATE TABLE IF NOT EXISTS assignment_documents (
  message_id TEXT PRIMARY KEY REFERENCES main_messages(id),
  goal_id TEXT NOT NULL REFERENCES goals(id),
  initial INTEGER NOT NULL CHECK(initial IN (0,1)),
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS documents_by_goal ON assignment_documents(goal_id,initial);
