-- Keep only the answers contributing to this streak. Older profiles know the
-- final answer for an existing proposal, but not necessarily the first two.
ALTER TABLE project_choice_patterns ADD COLUMN choices TEXT NOT NULL DEFAULT '[]';
UPDATE project_choice_patterns SET choices=json_array(
  (SELECT source_message FROM chat_memory_requests WHERE message_id=proposal)
) WHERE proposal IS NOT NULL;

CREATE TABLE project_memory_uses (
  id INTEGER PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES main_messages(id),
  goal_id TEXT REFERENCES goals(id),
  memory_id TEXT NOT NULL REFERENCES chat_memory(id),
  version INTEGER NOT NULL,
  subject TEXT NOT NULL,
  cue TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  project_name TEXT NOT NULL,
  origin TEXT NOT NULL CHECK(origin IN ('learned','settings','chat','correction')),
  sources TEXT NOT NULL
);
CREATE INDEX project_memory_uses_message ON project_memory_uses(message_id);
