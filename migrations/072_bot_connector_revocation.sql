-- Losing access invalidates CLI context containing event metadata.
CREATE TRIGGER IF NOT EXISTS invalidate_bot_source
AFTER UPDATE OF state ON connector_connections
WHEN NEW.state='access' AND OLD.state!='access'
BEGIN
  UPDATE bot_capabilities SET revision=revision+1
  WHERE EXISTS (
    SELECT 1 FROM json_each(bot_capabilities.settings,'$.connectors') c
    WHERE json_extract(c.value,'$.id')=NEW.id AND json_extract(c.value,'$.recent')=1
  );
END;

-- A reconnect may reuse the same connection ID. Never silently restore explicit
-- grants. Keep an empty array to deny all, since a missing list allows assigned rules.
CREATE TRIGGER IF NOT EXISTS revoke_bot_source
AFTER UPDATE OF state ON connector_connections
WHEN NEW.state IN ('disconnecting','disconnected') AND OLD.state NOT IN ('disconnecting','disconnected')
BEGIN
  UPDATE bot_capabilities SET revision=revision+1, settings=json_remove(settings,(
    SELECT c.fullkey FROM json_each(bot_capabilities.settings,'$.connectors') c
    WHERE json_extract(c.value,'$.id')=NEW.id
  ))
  WHERE EXISTS (
    SELECT 1 FROM json_each(bot_capabilities.settings,'$.connectors') c
    WHERE json_extract(c.value,'$.id')=NEW.id
  );
END;
