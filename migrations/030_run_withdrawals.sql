CREATE TABLE run_withdrawals (
  run_id TEXT PRIMARY KEY REFERENCES agent_runs(id) ON DELETE CASCADE
);

-- Older runs have no row: their provider dispatch cannot be inferred.
CREATE TABLE codex_turn_dispatch (
  run_id TEXT PRIMARY KEY REFERENCES agent_runs(id) ON DELETE CASCADE,
  attempted INTEGER NOT NULL DEFAULT 0 CHECK(attempted IN (0, 1))
);
