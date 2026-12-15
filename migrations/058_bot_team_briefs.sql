-- Only automatically planned assignments share the original request across stages.
CREATE TABLE IF NOT EXISTS bot_team_briefs (
  root TEXT PRIMARY KEY REFERENCES goals,
  request TEXT NOT NULL
);
