-- Live inputs are receipts only, never messages for the queue worker.
CREATE TABLE IF NOT EXISTS document_supplements(
 id TEXT PRIMARY KEY,
 root TEXT NOT NULL REFERENCES goals(id),
 run TEXT NOT NULL REFERENCES agent_runs(id),
 content TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN (
    'sending','queued','received','accepted','included','continued','rejected','unconfirmed','unlinked'
 ))
);
CREATE INDEX IF NOT EXISTS document_supplements_team ON document_supplements(root);
