CREATE TABLE uploads (
  name         TEXT PRIMARY KEY,                -- 32 lowercase hex chars = 128 random bits (OS RNG)
  uploader_id  INTEGER NOT NULL REFERENCES users(id),
  message_id   INTEGER NULL REFERENCES messages(id) ON DELETE CASCADE,  -- NULL until sent
  purpose      TEXT NOT NULL CHECK (purpose IN ('attachment', 'preview')),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  size         INTEGER NOT NULL,
  width        INTEGER NOT NULL,
  height       INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE UNIQUE INDEX one_attachment_per_message ON uploads (message_id) WHERE purpose = 'attachment';
