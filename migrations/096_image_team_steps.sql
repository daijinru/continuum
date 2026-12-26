-- One grant per original dispatch, referencing the original message. The
-- image bytes stay in conversation_images. Later turns have different keys.
CREATE TABLE IF NOT EXISTS image_team_steps (
 task_key TEXT PRIMARY KEY REFERENCES bot_tasks(task_key),
 message TEXT NOT NULL REFERENCES main_messages(id),
 position INTEGER NOT NULL,
 recipient TEXT NOT NULL,
 UNIQUE(message,position)
);
