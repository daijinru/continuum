ALTER TABLE main_messages ADD COLUMN project_id TEXT REFERENCES workspaces(id);
