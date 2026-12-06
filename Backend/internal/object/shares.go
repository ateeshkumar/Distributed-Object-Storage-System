package object

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"

	"Backend/internal/accesspolicy"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (h *Handler) createShare(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	objectID, ok := parseUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid object id"})
		return
	}
	tx, err := h.db.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create share link"})
		return
	}
	defer tx.Rollback(r.Context())
	var bucketID pgtype.UUID
	var key string
	var accessMode string
	err = tx.QueryRow(r.Context(), `
		SELECT o.bucket_id, o.object_key, b.access_mode
		FROM objects o JOIN buckets b ON b.id = o.bucket_id
		WHERE o.id = $1 AND b.user_id = $2 AND o.status = 'available'
		FOR SHARE OF b
	`, objectID, userID).Scan(&bucketID, &key, &accessMode)
	if err == pgx.ErrNoRows {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "object not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create share link"})
		return
	}
	if accessMode == "private" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "set the bucket access mode to public or protected before creating an object share link"})
		return
	}

	tokenBytes := make([]byte, 32)
	if _, err := rand.Read(tokenBytes); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create share link"})
		return
	}
	token := base64.RawURLEncoding.EncodeToString(tokenBytes)
	tokenDigest := sha256.Sum256([]byte(token))
	hash := hex.EncodeToString(tokenDigest[:])
	var shareID string
	if err := tx.QueryRow(r.Context(), `
		INSERT INTO object_shares (bucket_id, object_key, token_hash, created_by)
		VALUES ($1, $2, $3, $4) RETURNING id::text
	`, bucketID, key, hash, userID).Scan(&shareID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create share link"})
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create share link"})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{
		"share_id":   shareID,
		"share_path": "/api/v1/shared/" + token,
	})
}

func (h *Handler) revokeShares(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	objectID, ok := parseUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid object id"})
		return
	}
	var bucketID pgtype.UUID
	var key string
	err := h.db.QueryRow(r.Context(), `
		SELECT o.bucket_id, o.object_key
		FROM objects o JOIN buckets b ON b.id = o.bucket_id
		WHERE o.id = $1 AND b.user_id = $2 AND o.status = 'available'
	`, objectID, userID).Scan(&bucketID, &key)
	if err == pgx.ErrNoRows {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "object not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not revoke share links"})
		return
	}
	tag, err := h.db.Exec(r.Context(), `
		UPDATE object_shares SET revoked_at = NOW()
		WHERE bucket_id = $1 AND object_key = $2 AND revoked_at IS NULL
	`, bucketID, key)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not revoke share links"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"revoked": tag.RowsAffected()})
}

func (h *Handler) sharedDownload(w http.ResponseWriter, r *http.Request) {
	bucketID, key, allowedOrigins, ok := h.resolveShare(w, r)
	if !ok {
		return
	}
	if !accesspolicy.SetCORSHeaders(w, r, allowedOrigins, len(allowedOrigins) == 0) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin is not allowed for this bucket"})
		return
	}

	versionText := r.URL.Query().Get("v")
	var object Object
	var err error
	if versionText == "" {
		err = h.db.QueryRow(r.Context(), `
			SELECT id::text, object_key, version_number, size_bytes, content_type, COALESCE(checksum_sha256, ''), created_at, updated_at
			FROM objects WHERE bucket_id = $1 AND object_key = $2 AND is_latest AND status = 'available'
		`, bucketID, key).Scan(&object.ID, &object.Key, &object.Version, &object.SizeBytes, &object.ContentType, &object.Checksum, &object.CreatedAt, &object.UpdatedAt)
	} else {
		version, parseErr := strconv.ParseInt(versionText, 10, 64)
		if parseErr != nil || version < 1 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "version must be a positive integer"})
			return
		}
		err = h.db.QueryRow(r.Context(), `
			SELECT id::text, object_key, version_number, size_bytes, content_type, COALESCE(checksum_sha256, ''), created_at, updated_at
			FROM objects WHERE bucket_id = $1 AND object_key = $2 AND version_number = $3 AND status = 'available'
		`, bucketID, key, version).Scan(&object.ID, &object.Key, &object.Version, &object.SizeBytes, &object.ContentType, &object.Checksum, &object.CreatedAt, &object.UpdatedAt)
	}
	if err == pgx.ErrNoRows {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "shared object version not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not load shared object"})
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	h.streamObject(w, r, object, object.ID)
}

func (h *Handler) sharedOptions(w http.ResponseWriter, r *http.Request) {
	_, _, allowedOrigins, ok := h.resolveShare(w, r)
	if !ok {
		return
	}
	if !accesspolicy.SetCORSHeaders(w, r, allowedOrigins, len(allowedOrigins) == 0) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin is not allowed for this bucket"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) resolveShare(w http.ResponseWriter, r *http.Request) (pgtype.UUID, string, []string, bool) {
	token := chi.URLParam(r, "token")
	if token == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "share link not found"})
		return pgtype.UUID{}, "", nil, false
	}
	digest := sha256.Sum256([]byte(token))
	hash := hex.EncodeToString(digest[:])
	var bucketID pgtype.UUID
	var key string
	var accessMode string
	var allowedOrigins []string
	err := h.db.QueryRow(r.Context(), `
		SELECT s.bucket_id, s.object_key, b.access_mode, b.allowed_origins
		FROM object_shares s JOIN buckets b ON b.id = s.bucket_id
		WHERE s.token_hash = $1 AND s.revoked_at IS NULL
	`, hash).Scan(&bucketID, &key, &accessMode, &allowedOrigins)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "share link not found"})
		return pgtype.UUID{}, "", nil, false
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not resolve share link"})
		return pgtype.UUID{}, "", nil, false
	}
	if accessMode == "private" {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "share link not found"})
		return pgtype.UUID{}, "", nil, false
	}
	return bucketID, key, allowedOrigins, true
}
