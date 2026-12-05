ALTER TABLE multipart_uploads
    DROP CONSTRAINT multipart_uploads_status_check,
    ADD CONSTRAINT multipart_uploads_status_check CHECK (status IN ('open', 'completing', 'completed', 'aborted', 'expired'));
