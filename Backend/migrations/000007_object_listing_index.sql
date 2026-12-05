CREATE INDEX objects_listing_idx
    ON objects (bucket_id, is_latest, created_at DESC, id DESC);
