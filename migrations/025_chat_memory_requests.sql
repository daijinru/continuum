CREATE TABLE chat_memory_requests(
  message_id TEXT PRIMARY KEY REFERENCES main_messages(id),
  source_message TEXT NOT NULL REFERENCES main_messages(id),
  memory_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('save','forget')),
  edit TEXT NOT NULL,
  applied INTEGER,
  receipt TEXT REFERENCES main_messages(id)
);
CREATE INDEX chat_memory_receipt ON chat_memory_requests(receipt);
CREATE TRIGGER chat_memory_answer AFTER UPDATE OF receipt ON chat_memory_requests BEGIN
  INSERT OR REPLACE INTO conversation_changes(message_id) VALUES(NEW.message_id);
END;
