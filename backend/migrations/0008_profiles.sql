CREATE TABLE profile_images (
    name TEXT PRIMARY KEY,
    uploader_id INTEGER NOT NULL REFERENCES users(id),
    content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
    size INTEGER NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);

ALTER TABLE users ADD COLUMN display_name TEXT NULL;
ALTER TABLE users ADD COLUMN avatar TEXT NULL REFERENCES profile_images(name) ON DELETE SET NULL;

CREATE TABLE server_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NULL,
    icon TEXT NULL REFERENCES profile_images(name) ON DELETE SET NULL
);

INSERT INTO server_settings (id) VALUES (1);
