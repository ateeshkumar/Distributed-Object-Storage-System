ALTER TABLE buckets
ADD CONSTRAINT buckets_name_format_check CHECK (
    name ~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$'
    AND POSITION('..' IN name) = 0
    AND POSITION('.-' IN name) = 0
    AND POSITION('-.' IN name) = 0
);
