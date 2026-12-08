CREATE INDEX signed_transfer_nonces_expiry_idx
    ON signed_transfer_nonces (expires_at);
