CREATE TABLE chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    checksum_sha256 CHAR(64) NOT NULL,
    size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
    storage_key CHAR(64) NOT NULL,
    state TEXT NOT NULL DEFAULT 'available' CHECK (state IN ('available', 'deleting')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (checksum_sha256, size_bytes)
);
