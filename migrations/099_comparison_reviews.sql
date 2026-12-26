-- Each independent review is valid only for the content it received.
CREATE TABLE IF NOT EXISTS comparison_reviews (
  run_id TEXT PRIMARY KEY REFERENCES agent_runs(id),
  versions TEXT NOT NULL
);
