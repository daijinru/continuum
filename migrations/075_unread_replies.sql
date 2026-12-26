-- Track only new, visible replies. Never mark old history unread on upgrade.
-- A replacement reply gets a new id so a late acknowledgement cannot hide it.
CREATE TABLE IF NOT EXISTS unread_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  direct TEXT UNIQUE REFERENCES bot_chat_rows(message_id),
  group_turn TEXT UNIQUE REFERENCES bot_group_turns(id),
  CHECK ((direct IS NULL) <> (group_turn IS NULL))
);

CREATE TRIGGER IF NOT EXISTS unread_direct_reply AFTER INSERT ON raw_events
WHEN NEW.type IN ('run.failed','run.interrupted','system.disconnected') OR
     (NEW.type='agent.message' AND coalesce(json_extract(NEW.payload,'$.phase'),'')<>'commentary')
BEGIN
  INSERT OR REPLACE INTO unread_replies(direct)
    SELECT h.message_id FROM agent_runs r JOIN bot_chat_rows h ON h.message_id=r.key
    JOIN user_messages u ON u.id=h.message_id AND u.goal_id=r.goal_id
    JOIN bot_conversations c ON c.id=h.chat_id AND c.state='active'
    WHERE r.id=NEW.run_id AND NEW.title<>'';
END;
CREATE TRIGGER IF NOT EXISTS unread_folder_error AFTER INSERT ON bot_folder_errors
BEGIN
  INSERT OR REPLACE INTO unread_replies(direct)
    SELECT message_id FROM bot_chat_rows WHERE message_id=NEW.message_id;
END;
CREATE TRIGGER IF NOT EXISTS dismiss_archived_replies AFTER UPDATE OF state ON bot_conversations
WHEN NEW.state<>'active'
BEGIN
  DELETE FROM unread_replies WHERE direct IN
    (SELECT message_id FROM bot_chat_rows WHERE chat_id=NEW.id);
END;

CREATE TRIGGER IF NOT EXISTS unread_group_answer AFTER INSERT ON bot_group_turns
WHEN NEW.answer<>''
BEGIN
  INSERT INTO unread_replies(group_turn) VALUES(NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS unread_group_delivery AFTER INSERT ON bot_group_receipts
WHEN NEW.origin LIKE 'plan:%' AND NEW.body<>''
BEGIN
  INSERT INTO unread_replies(group_turn)
    SELECT id FROM bot_group_turns WHERE root=substr(NEW.origin,6);
END;
CREATE TRIGGER IF NOT EXISTS dismiss_reopened_reply AFTER UPDATE OF origin ON bot_group_receipts
BEGIN
  DELETE FROM unread_replies WHERE group_turn=
    (SELECT id FROM bot_group_turns WHERE root=substr(OLD.origin,6));
END;
