ALTER TABLE buckets
    ADD COLUMN access_mode TEXT NOT NULL DEFAULT 'private' CHECK (access_mode IN ('private', 'public', 'protected')),
    ADD COLUMN allowed_origins TEXT[] NOT NULL DEFAULT '{}';
