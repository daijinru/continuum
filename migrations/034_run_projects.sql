-- A project chosen for a follow-up belongs to this execution chain.
ALTER TABLE user_messages ADD COLUMN project_id TEXT REFERENCES workspaces(id);
CREATE TABLE run_projects (
  run_id TEXT PRIMARY KEY REFERENCES agent_runs(id),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id)
);
CREATE VIEW run_workspaces AS
  SELECT r.id run_id, p.workspace_id project_id, coalesce(p.workspace_id, (
    SELECT h.workspace_id FROM directory_holds h WHERE h.goal_id=r.goal_id
      AND h.replacement_path IS NOT NULL AND h.resolved_at>=r.created
      ORDER BY h.resolved_at LIMIT 1), g.workspace_id) workspace_id
  FROM agent_runs r JOIN goals g ON g.id=r.goal_id
  LEFT JOIN run_projects p ON p.run_id=r.id;
