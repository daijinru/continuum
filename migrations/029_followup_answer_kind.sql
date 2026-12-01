ALTER TABLE followup_questions ADD COLUMN answer_kind TEXT NOT NULL DEFAULT 'information'
  CHECK(answer_kind IN ('information','revision'));
