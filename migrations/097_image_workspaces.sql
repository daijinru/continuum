-- The folder may contain outputs only. Original image grants remain
-- per step and do not join document follow-up or repair workflows.
CREATE TABLE IF NOT EXISTS image_workspaces (
 message TEXT PRIMARY KEY REFERENCES main_messages(id),
 workspace TEXT NOT NULL UNIQUE REFERENCES workspaces(id),
 root TEXT NOT NULL UNIQUE REFERENCES goals(id)
);

CREATE VIEW IF NOT EXISTS shared_output_folders AS
 SELECT message,workspace,root FROM image_workspaces
 UNION ALL
 SELECT w.message,w.workspace,a.goal_id root FROM document_workspaces w
 JOIN assignment_documents a ON a.message_id=w.message AND a.initial=1;
