ALTER TABLE objects
    DROP CONSTRAINT objects_bucket_id_object_key_key,
    ADD COLUMN version_number BIGINT NOT NULL DEFAULT 1,
    ADD COLUMN is_latest BOOLEAN NOT NULL DEFAULT TRUE;
