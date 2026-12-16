-- Restrict the individual queued step, never the Bot or a later follow-up.
CREATE TABLE IF NOT EXISTS bot_task_reads (
  task_key TEXT PRIMARY KEY REFERENCES bot_tasks
);
