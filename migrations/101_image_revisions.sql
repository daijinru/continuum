-- A revision is a new grant for the original two members. Do not copy images.
CREATE TABLE IF NOT EXISTS image_revisions (
 receipt TEXT PRIMARY KEY REFERENCES main_messages(id),
 source TEXT NOT NULL REFERENCES image_workspaces(message),
 revision TEXT NOT NULL UNIQUE REFERENCES main_messages(id),
 instruction TEXT NOT NULL,
 images TEXT NOT NULL
);
