-- A separate opt-in keeps existing keyword and follow-up policies unchanged on upgrade.
CREATE TABLE IF NOT EXISTS context_volunteers (
  bot_id TEXT PRIMARY KEY REFERENCES group_participation
);

-- A queued choice cannot outlive the role or execution grants it was based on.
CREATE TRIGGER IF NOT EXISTS changed_volunteer AFTER UPDATE OF name,role,revision ON bots
WHEN OLD.name<>NEW.name OR OLD.role<>NEW.role OR OLD.revision<>NEW.revision BEGIN
  UPDATE group_participation SET revision=revision+1 WHERE bot_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS changed_volunteer_tools AFTER UPDATE OF revision ON bot_capabilities
WHEN OLD.revision<>NEW.revision BEGIN
  UPDATE group_participation SET revision=revision+1 WHERE bot_id=NEW.bot_id;
END;
CREATE TRIGGER IF NOT EXISTS first_volunteer_tools AFTER INSERT ON bot_capabilities BEGIN
  UPDATE group_participation SET revision=revision+1 WHERE bot_id=NEW.bot_id;
END;
