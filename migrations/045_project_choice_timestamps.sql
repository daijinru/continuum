-- Some early v27 tables had no timestamp. The migration runner adds the
-- missing column before this backfill. Restore only dates supported by history.
UPDATE project_choice_patterns AS p
SET last_choice = coalesce(
  (SELECT max(m.created) FROM json_each(p.choices) c JOIN main_messages m ON m.id=c.value),
  (SELECT m.created FROM main_messages m WHERE m.id=p.proposal),
  ''
)
WHERE last_choice='';
