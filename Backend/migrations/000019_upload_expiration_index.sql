CREATE INDEX multipart_upload_expiration_idx ON multipart_uploads (status, expires_at);
