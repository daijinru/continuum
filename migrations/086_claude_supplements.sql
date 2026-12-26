-- A supplement answered as a separate Claude turn shares the parent run.
CREATE TABLE IF NOT EXISTS supplement_replies (
  message TEXT PRIMARY KEY REFERENCES user_messages, body TEXT NOT NULL
);
