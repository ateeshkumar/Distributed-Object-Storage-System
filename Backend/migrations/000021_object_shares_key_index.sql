CREATE INDEX object_shares_active_key_idx
    ON object_shares (bucket_id, object_key)
    WHERE revoked_at IS NULL;
