CREATE TABLE github_accounts (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  github_user TEXT NOT NULL,
  current INTEGER NOT NULL DEFAULT 0,
  UNIQUE(client_id,github_user)
);
CREATE UNIQUE INDEX github_current_account ON github_accounts(client_id) WHERE current=1;
ALTER TABLE connector_connections ADD COLUMN github_account TEXT REFERENCES github_accounts(id);
ALTER TABLE connector_connections ADD COLUMN github_installation INTEGER;
