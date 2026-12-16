-- Reserve each member's share at dispatch. Later runs and legacy plans have no claim on it.
CREATE TABLE IF NOT EXISTS bot_task_budgets (
  task_key TEXT PRIMARY KEY REFERENCES bot_tasks(task_key),
  allowance INTEGER NOT NULL CHECK (allowance > 0)
);
