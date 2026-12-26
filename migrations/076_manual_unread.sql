-- Automatic receipts may only remove automatic entries. A manual reminder
-- gets a fresh id, so an acknowledgement already in flight cannot clear it.

-- Only manual changes need to send the row again to other open windows.
CREATE TRIGGER IF NOT EXISTS manual_unread_added AFTER INSERT ON unread_replies WHEN NEW.manual=1
BEGIN
  UPDATE bot_chat_rows SET version=(SELECT max(version)+1 FROM bot_chat_rows)
    WHERE message_id=NEW.direct;
  UPDATE bot_group_turns SET version=(SELECT max(version)+1 FROM bot_group_turns t WHERE t.thread_id=bot_group_turns.thread_id)
    WHERE id=NEW.group_turn;
END;
CREATE TRIGGER IF NOT EXISTS manual_unread_removed AFTER DELETE ON unread_replies WHEN OLD.manual=1
BEGIN
  UPDATE bot_chat_rows SET version=(SELECT max(version)+1 FROM bot_chat_rows)
    WHERE message_id=OLD.direct;
  UPDATE bot_group_turns SET version=(SELECT max(version)+1 FROM bot_group_turns t WHERE t.thread_id=bot_group_turns.thread_id)
    WHERE id=OLD.group_turn;
END;
