CREATE TABLE connector_connections(
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, source TEXT NOT NULL, identity TEXT NOT NULL,
  state TEXT NOT NULL, cursor TEXT NOT NULL, last_success TEXT, next_check TEXT NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0, has_secret INTEGER NOT NULL DEFAULT 0, UNIQUE(provider,source,identity)
);
CREATE UNIQUE INDEX connector_live_source ON connector_connections(provider,source) WHERE state!='disconnected';
CREATE TABLE connector_subscriptions(
  id TEXT PRIMARY KEY, connection_id TEXT NOT NULL REFERENCES connector_connections(id),
  event_type TEXT NOT NULL, filter TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES authorized_projects(workspace_id),
  instruction TEXT NOT NULL, language TEXT NOT NULL, enabled INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX connector_rules ON connector_subscriptions(connection_id);
CREATE TABLE connector_events(
  connection_id TEXT NOT NULL REFERENCES connector_connections(id), event_id TEXT NOT NULL,
  kind TEXT NOT NULL, filter TEXT NOT NULL, resource TEXT NOT NULL, link TEXT NOT NULL, occurred TEXT NOT NULL,
  PRIMARY KEY(connection_id,event_id)
);
CREATE TABLE connector_decisions(
  connection_id TEXT NOT NULL, event_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL REFERENCES connector_subscriptions(id), revision INTEGER NOT NULL,
  expected_filter TEXT NOT NULL, outcome TEXT NOT NULL, goal_id TEXT UNIQUE REFERENCES goals(id),
  PRIMARY KEY(connection_id,event_id,subscription_id),
  FOREIGN KEY(connection_id,event_id) REFERENCES connector_events(connection_id,event_id)
);
