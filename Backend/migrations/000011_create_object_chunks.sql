CREATE TABLE object_chunks (
    object_id UUID NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
    chunk_id UUID NOT NULL REFERENCES chunks(id),
    sequence_number INTEGER NOT NULL CHECK (sequence_number >= 0),
    offset_bytes BIGINT NOT NULL CHECK (offset_bytes >= 0),
    PRIMARY KEY (object_id, sequence_number)
);
