-- Keep the same file identity used by delivery downloads. Never store contents.
CREATE TABLE IF NOT EXISTS delivery_reviews (
  origin TEXT NOT NULL REFERENCES delivery_checks(origin),
  run_id TEXT PRIMARY KEY REFERENCES agent_runs(id),
  versions TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS delivery_reviews_origin ON delivery_reviews(origin);
