CREATE TABLE gitlab_instances (
  id TEXT PRIMARY KEY, base TEXT NOT NULL, client_id TEXT NOT NULL,
  UNIQUE(base,client_id)
);
CREATE TABLE gitlab_accounts (
  id TEXT PRIMARY KEY, instance TEXT NOT NULL REFERENCES gitlab_instances(id),
  user_id TEXT NOT NULL, username TEXT NOT NULL, state TEXT NOT NULL,
  UNIQUE(instance,user_id)
);
