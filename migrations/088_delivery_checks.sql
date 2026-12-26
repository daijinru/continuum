-- One baseline per run or public team. Recovery reuses the original baseline.
CREATE TABLE IF NOT EXISTS delivery_checks (
  origin TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES agent_runs(id),
  baseline TEXT NOT NULL,
  receipt TEXT
);
