CREATE TABLE signed_transfer_nonces (
    id TEXT PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{40,64}$'),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
