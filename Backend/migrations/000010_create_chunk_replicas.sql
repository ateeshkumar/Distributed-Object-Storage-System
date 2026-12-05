CREATE TABLE chunk_replicas (
    chunk_id UUID NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
    node_id UUID NOT NULL REFERENCES storage_nodes(id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'available' CHECK (state IN ('available', 'failed', 'deleting')),
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (chunk_id, node_id)
);
