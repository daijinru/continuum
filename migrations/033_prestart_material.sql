CREATE TABLE main_intake_answers(
  question_id TEXT PRIMARY KEY REFERENCES main_messages(id),
  request_id TEXT NOT NULL REFERENCES main_messages(id),
  answer_id TEXT NOT NULL UNIQUE REFERENCES main_messages(id),
  next_question_id TEXT UNIQUE REFERENCES main_messages(id),
  kind TEXT NOT NULL CHECK(kind IN ('complete','partial','held','declined'))
);
CREATE INDEX main_intake_by_request ON main_intake_answers(request_id);

DROP VIEW main_input_images;
CREATE VIEW main_input_images AS
SELECT message_id, id image_id, 1 input_order, position FROM conversation_images WHERE message_id IS NOT NULL
UNION ALL
SELECT c.resolved_by, i.id, 0, i.position FROM followup_clarifications c
JOIN conversation_images i ON i.message_id=c.request_id WHERE c.resolved_by IS NOT NULL
UNION ALL
SELECT final.answer_id, i.id, source.seq-receipt.seq, i.position
FROM main_intake_answers final
JOIN main_messages receipt ON receipt.id=final.answer_id
JOIN main_messages source ON source.id=final.request_id OR source.id IN (
  SELECT prior.answer_id FROM main_intake_answers prior
  WHERE prior.request_id=final.request_id AND prior.next_question_id IS NOT NULL
)
JOIN conversation_images i ON i.message_id=source.id
WHERE final.kind='complete' AND source.seq<receipt.seq;
