CREATE INDEX chat_replies ON main_messages(reply_to) WHERE reply_to IS NOT NULL;

-- Stop at the first message with records of its own. These edges are for
-- displaying evidence only. main_refs still describes direct assignment scope.
CREATE VIEW chat_record_parents AS
SELECT m.id, m.seq, m.reply_to, m.role FROM main_messages m
WHERE m.reply_to IS NOT NULL AND (m.role='user' OR m.kind IN ('ack','answer','question'))
  AND coalesce(m.origin,'') NOT GLOB 'run:*'
  AND NOT EXISTS (SELECT 1 FROM main_refs r WHERE r.message_id=m.id);

CREATE VIEW chat_quoted_record_sources AS
SELECT answer.id message_id, (
  WITH RECURSIVE chain(id,child_seq) AS (
    SELECT answer.reply_to,answer.seq
    UNION ALL
    SELECT p.reply_to,p.seq FROM chain c JOIN chat_record_parents p ON p.id=c.id AND p.seq<c.child_seq
  )
  SELECT m.id FROM chain c JOIN main_messages m ON m.id=c.id AND m.seq<c.child_seq
  WHERE m.origin GLOB 'run:*' OR EXISTS (SELECT 1 FROM main_refs r WHERE r.message_id=m.id)
  LIMIT 1
) source_id FROM chat_record_parents answer WHERE answer.role='assistant';

-- Adding a source link or renaming its assignment also changes the replies
-- that display it. Include them in the existing incremental chat feed.
CREATE TRIGGER chat_quoted_records_changed AFTER INSERT ON conversation_changes
WHEN EXISTS (SELECT 1 FROM main_refs WHERE message_id=NEW.message_id)
 AND EXISTS (SELECT 1 FROM main_messages WHERE reply_to=NEW.message_id)
BEGIN
  INSERT OR REPLACE INTO conversation_changes(message_id)
  WITH RECURSIVE affected(id,seq,role) AS (
    SELECT id,seq,role FROM main_messages WHERE id=NEW.message_id
    UNION ALL
    SELECT p.id,p.seq,p.role FROM affected a JOIN chat_record_parents p ON p.reply_to=a.id AND p.seq>a.seq
  )
  SELECT id FROM affected WHERE id<>NEW.message_id AND role='assistant';
END;
