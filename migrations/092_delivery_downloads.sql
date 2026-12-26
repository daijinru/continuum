-- Pin delivery metadata privately. Keep bytes in the task directory.
CREATE TABLE IF NOT EXISTS delivery_downloads (
  origin TEXT NOT NULL REFERENCES delivery_checks(origin),
  position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 7),
  workspace TEXT NOT NULL REFERENCES workspaces(id),
  version TEXT NOT NULL,
  PRIMARY KEY(origin,position)
);
