CREATE INDEX app_credential_audit_lookup_idx
    ON app_credential_audit_events (bucket_id, created_at DESC, id DESC);
