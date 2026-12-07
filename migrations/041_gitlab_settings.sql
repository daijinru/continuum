ALTER TABLE gitlab_instances ADD COLUMN redirect_uri TEXT;
ALTER TABLE gitlab_instances ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;

-- A project and a user ID are both local to a GitLab service. Keep the issuer
-- with historical accounts even when their saved application moves elsewhere.
ALTER TABLE gitlab_accounts RENAME TO gitlab_accounts_v40;
CREATE TABLE gitlab_accounts (
  id TEXT PRIMARY KEY, instance TEXT NOT NULL REFERENCES gitlab_instances(id),
  base TEXT NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL, state TEXT NOT NULL,
  UNIQUE(instance,base,user_id)
);
INSERT INTO gitlab_accounts(id,instance,base,user_id,username,state)
  SELECT a.id,a.instance,i.base,a.user_id,a.username,a.state
  FROM gitlab_accounts_v40 a JOIN gitlab_instances i ON i.id=a.instance;
DROP TABLE gitlab_accounts_v40;
