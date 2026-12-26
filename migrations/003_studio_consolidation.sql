-- LUM-300: Studio consolidation (chat organization, attachments, prompts, image library tags, live job queue metadata)

ALTER TABLE conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));
ALTER TABLE conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1));
ALTER TABLE conversations ADD COLUMN folder TEXT NOT NULL DEFAULT '';
ALTER TABLE conversations ADD COLUMN model TEXT;
ALTER TABLE conversations ADD COLUMN system_prompt TEXT;
ALTER TABLE conversations ADD COLUMN params TEXT;
ALTER TABLE conversations ADD COLUMN updated_at TEXT;

CREATE INDEX conversations_owner_org ON conversations(principal_id, archived, pinned DESC, id DESC);

ALTER TABLE messages ADD COLUMN metadata TEXT;

ALTER TABLE images ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE images ADD COLUMN collection TEXT NOT NULL DEFAULT '';

ALTER TABLE image_jobs ADD COLUMN provider TEXT NOT NULL DEFAULT 'mock';
ALTER TABLE image_jobs ADD COLUMN external_id TEXT;
ALTER TABLE image_jobs ADD COLUMN progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100);
ALTER TABLE image_jobs ADD COLUMN stage TEXT NOT NULL DEFAULT 'queued';
ALTER TABLE image_jobs ADD COLUMN updated_ms INTEGER;
ALTER TABLE image_jobs ADD COLUMN credit_held INTEGER NOT NULL DEFAULT 0 CHECK (credit_held IN (0, 1));
ALTER TABLE image_jobs ADD COLUMN credit_period INTEGER;
ALTER TABLE image_jobs ADD COLUMN credit_cost INTEGER NOT NULL DEFAULT 0;

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  principal_id INTEGER NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
  conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
  message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  kind TEXT NOT NULL CHECK (kind IN ('text', 'image')),
  extracted_text TEXT,
  content BLOB,
  created_ms INTEGER NOT NULL
) STRICT;

CREATE INDEX attachments_owner_created ON attachments(principal_id, created_ms DESC);
CREATE INDEX attachments_message ON attachments(message_id);

CREATE TABLE saved_prompts (
  id TEXT PRIMARY KEY,
  principal_id INTEGER NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('chat', 'imagine', 'system')),
  prompt TEXT NOT NULL,
  negative_prompt TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  params TEXT,
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  use_count INTEGER NOT NULL DEFAULT 0,
  created_ms INTEGER NOT NULL,
  updated_ms INTEGER NOT NULL
) STRICT;

CREATE INDEX saved_prompts_owner_order ON saved_prompts(principal_id, favorite DESC, updated_ms DESC);
