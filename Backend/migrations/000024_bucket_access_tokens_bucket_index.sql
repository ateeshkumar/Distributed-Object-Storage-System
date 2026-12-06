CREATE INDEX bucket_access_tokens_active_bucket_idx
    ON bucket_access_tokens (bucket_id, expires_at)
    WHERE revoked_at IS NULL;
