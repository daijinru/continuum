ALTER TABLE inbox_items ADD COLUMN single_use INTEGER NOT NULL DEFAULT 0 CHECK(single_use IN (0,1));
