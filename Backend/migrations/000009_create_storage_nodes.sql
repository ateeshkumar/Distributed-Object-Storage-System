CREATE TABLE storage_nodes (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    base_url TEXT NOT NULL,
    capacity_bytes BIGINT NOT NULL CHECK (capacity_bytes > 0),
    used_bytes BIGINT NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
    status TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('healthy', 'offline', 'draining')),
    last_heartbeat TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
