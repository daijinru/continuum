-- Only the final, explicitly synthesis-only step of an automatic team.
CREATE TABLE IF NOT EXISTS bot_task_reports (
  task_key TEXT PRIMARY KEY REFERENCES bot_task_reads(task_key)
);
