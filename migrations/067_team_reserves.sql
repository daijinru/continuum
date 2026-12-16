-- Keep historical allocations unchanged. A reserve is part of the original
-- allowance, never an extra allocation or a new permission.
CREATE TABLE IF NOT EXISTS team_reserves (
  task_key TEXT PRIMARY KEY REFERENCES bot_task_budgets(task_key),
  followup INTEGER NOT NULL CHECK(followup >= 0),
  validation INTEGER NOT NULL CHECK(validation >= 0)
);
