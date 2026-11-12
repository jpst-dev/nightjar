CREATE TABLE link_previews (
  message_id  INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  site        TEXT NULL,
  title       TEXT NULL,
  description TEXT NULL,
  image_name  TEXT NULL REFERENCES uploads(name) ON DELETE SET NULL,  -- purpose = 'preview'
  fetched_at  INTEGER NOT NULL
);
