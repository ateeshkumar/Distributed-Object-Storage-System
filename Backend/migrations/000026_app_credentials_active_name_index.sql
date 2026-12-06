CREATE UNIQUE INDEX app_credentials_active_name_idx
    ON app_credentials (bucket_id, lower(name))
    WHERE revoked_at IS NULL;
