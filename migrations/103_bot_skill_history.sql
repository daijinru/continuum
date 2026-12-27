-- Both profile edits and shared library propagation replace the capability
-- document. Only the previous skills belong in this Bot's local undo history.
CREATE TABLE IF NOT EXISTS bot_skill_history (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  saved_at TEXT NOT NULL,
  skills TEXT NOT NULL,
  PRIMARY KEY (bot_id, revision)
);

CREATE TRIGGER IF NOT EXISTS remember_bot_skills
AFTER UPDATE OF settings ON bot_capabilities
WHEN json_array_length(OLD.settings, '$.skills') > 0
 AND json_extract(OLD.settings, '$.skills') IS NOT json_extract(NEW.settings, '$.skills')
BEGIN
  INSERT INTO bot_skill_history(bot_id, revision, saved_at, skills)
  VALUES(OLD.bot_id, OLD.revision, strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    json_extract(OLD.settings, '$.skills'));
  DELETE FROM bot_skill_history WHERE bot_id = OLD.bot_id AND revision IN (
    SELECT revision FROM bot_skill_history WHERE bot_id = OLD.bot_id
    ORDER BY revision DESC LIMIT -1 OFFSET 20
  );
END;
