ALTER TABLE images ADD COLUMN metadata TEXT;
ALTER TABLE images ADD COLUMN created_ms INTEGER;
ALTER TABLE images ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1));
CREATE INDEX images_owner_created ON images(principal_id, created_ms DESC, id DESC);

CREATE TABLE image_jobs (
  id TEXT PRIMARY KEY,
  principal_id INTEGER NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
  request_key TEXT NOT NULL,
  input TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','processing','completed','failed')),
  created_ms INTEGER NOT NULL,
  lease_until INTEGER,
  claim TEXT,
  image_id TEXT REFERENCES images(id),
  error TEXT,
  UNIQUE (principal_id, request_key)
) STRICT;

CREATE UNIQUE INDEX image_jobs_active ON image_jobs(principal_id) WHERE state IN ('pending', 'processing');
CREATE INDEX image_jobs_owner_created ON image_jobs(principal_id, created_ms DESC, id DESC);
