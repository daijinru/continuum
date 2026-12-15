-- The original chat has the Bot's UUID, matching its stable history cursor.
CREATE TABLE IF NOT EXISTS bot_conversations (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots,
  title TEXT NOT NULL DEFAULT '',
  updated TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','archived','deleted')),
  tokens INTEGER
);
CREATE INDEX IF NOT EXISTS conversations_by_bot ON bot_conversations(bot_id,state,updated DESC);
CREATE TABLE IF NOT EXISTS bot_conversation_goals (
  goal_id TEXT PRIMARY KEY REFERENCES bot_goals,
  conversation_id TEXT NOT NULL REFERENCES bot_conversations,
  revision INTEGER NOT NULL,
  UNIQUE(conversation_id,revision)
);
INSERT OR IGNORE INTO bot_conversations(id,bot_id,title,updated,tokens)
  SELECT b.id,b.id,
    coalesce((SELECT substr(u.content,1,48) FROM bot_chat_rows h JOIN user_messages u ON u.id=h.message_id
              WHERE h.chat_id=b.id ORDER BY h.seq LIMIT 1),''),
    coalesce((SELECT u.created FROM bot_chat_rows h JOIN user_messages u ON u.id=h.message_id
              WHERE h.chat_id=b.id ORDER BY h.seq DESC LIMIT 1),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    (SELECT sum(t.total) FROM bot_goals g JOIN token_usage t ON t.goal_id=g.goal_id
     WHERE g.bot_id=b.id AND g.chat_revision IS NOT NULL)
  FROM custom_bots b;
INSERT OR IGNORE INTO bot_conversation_goals(goal_id,conversation_id,revision)
  SELECT goal_id,bot_id,chat_revision FROM bot_goals WHERE chat_revision IS NOT NULL;

DROP TRIGGER IF EXISTS bot_message_added;
CREATE TRIGGER bot_message_added AFTER INSERT ON user_messages BEGIN
  INSERT INTO bot_chat_rows(message_id,chat_id,version)
    SELECT NEW.id,conversation_id,(SELECT coalesce(max(version),0)+1 FROM bot_chat_rows)
    FROM bot_conversation_goals WHERE goal_id=NEW.goal_id;
  UPDATE bot_conversations SET updated=NEW.created,
    title=CASE WHEN title='' THEN substr(NEW.content,1,48) ELSE title END
    WHERE id=(SELECT conversation_id FROM bot_conversation_goals WHERE goal_id=NEW.goal_id);
END;
-- Codex reports a cumulative snapshot per thread. Claude reports per run.
-- Apply only the difference on updates to keep reads independent of chat length.
CREATE TRIGGER IF NOT EXISTS bot_tokens_insert AFTER INSERT ON token_usage BEGIN
  UPDATE bot_conversations SET tokens=coalesce(tokens,0)+NEW.total
    WHERE id=(SELECT conversation_id FROM bot_conversation_goals WHERE goal_id=NEW.goal_id);
END;
CREATE TRIGGER IF NOT EXISTS bot_tokens_update AFTER UPDATE OF total ON token_usage BEGIN
  UPDATE bot_conversations SET tokens=coalesce(tokens,0)+NEW.total-OLD.total
    WHERE id=(SELECT conversation_id FROM bot_conversation_goals WHERE goal_id=NEW.goal_id);
END;
CREATE INDEX IF NOT EXISTS messages_by_goal_status ON user_messages(goal_id,status);
