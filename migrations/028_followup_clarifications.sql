CREATE TABLE followup_clarifications (
  message_id TEXT PRIMARY KEY REFERENCES main_messages(id),
  question_id TEXT NOT NULL REFERENCES main_messages(id),
  request_id TEXT NOT NULL REFERENCES main_messages(id),
  resolved_by TEXT UNIQUE REFERENCES main_messages(id)
);

-- A reply can explicitly assign the preceding message and its images together.
CREATE VIEW main_input_images AS
SELECT message_id, id image_id, 1 input_order, position FROM conversation_images WHERE message_id IS NOT NULL
UNION ALL
SELECT c.resolved_by, i.id, 0, i.position FROM followup_clarifications c
JOIN conversation_images i ON i.message_id=c.request_id WHERE c.resolved_by IS NOT NULL;
