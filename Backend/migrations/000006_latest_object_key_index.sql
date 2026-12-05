CREATE UNIQUE INDEX objects_one_latest_per_key_idx
    ON objects (bucket_id, object_key)
    WHERE is_latest;
