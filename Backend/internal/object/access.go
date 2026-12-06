package object

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"

	"Backend/internal/accesspolicy"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type bucketReadPolicy struct {
	mode    string
	origins []string
}

var errInvalidAccessVersion = errors.New("version must be a positive integer")

func (h *Handler) bucketAccessOptions(w http.ResponseWriter, r *http.Request) {
	_, policy, ok := h.loadBucketReadPolicy(w, r)
	if !ok {
		return
	}
	if policy.mode == "private" {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	if !accesspolicy.SetCORSHeaders(w, r, policy.origins, len(policy.origins) == 0) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin is not allowed for this bucket"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) bucketAccessObjects(w http.ResponseWriter, r *http.Request) {
	bucketID, policy, ok := h.loadBucketReadPolicy(w, r)
	if !ok {
		return
	}
	if policy.mode == "private" {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	if !accesspolicy.SetCORSHeaders(w, r, policy.origins, len(policy.origins) == 0) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin is not allowed for this bucket"})
		return
	}
	if policy.mode == "protected" && !h.validBucketReadToken(r, bucketID) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "a valid X-Bucket-Token is required"})
		return
	}
	w.Header().Set("Cache-Control", "no-store")

	query := r.URL.Query()
	_, hasKey := query["key"]
	if hasKey {
		key := query.Get("key")
		if key == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a non-empty key is required"})
			return
		}
		object, err := h.loadAccessibleObject(r, bucketID, key, query.Get("v"))
		if errors.Is(err, pgx.ErrNoRows) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "object version not found"})
			return
		}
		if errors.Is(err, errInvalidAccessVersion) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not load object"})
			return
		}
		h.streamObject(w, r, object, object.ID)
		return
	}
	if query.Has("v") {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "key is required when selecting a version"})
		return
	}
	h.listAccessibleObjects(w, r, bucketID)
}

func (h *Handler) loadBucketReadPolicy(w http.ResponseWriter, r *http.Request) (pgtype.UUID, bucketReadPolicy, bool) {
	bucketID, ok := parseUUID(chi.URLParam(r, "bucketID"))
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return pgtype.UUID{}, bucketReadPolicy{}, false
	}
	var policy bucketReadPolicy
	err := h.db.QueryRow(r.Context(), "SELECT access_mode, allowed_origins FROM buckets WHERE id = $1", bucketID).Scan(&policy.mode, &policy.origins)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return pgtype.UUID{}, bucketReadPolicy{}, false
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not load bucket access policy"})
		return pgtype.UUID{}, bucketReadPolicy{}, false
	}
	return bucketID, policy, true
}

func (h *Handler) validBucketReadToken(r *http.Request, bucketID pgtype.UUID) bool {
	token := r.Header.Get("X-Bucket-Token")
	if token == "" {
		return false
	}
	digest := sha256.Sum256([]byte(token))
	tokenHash := hex.EncodeToString(digest[:])
	var valid bool
	err := h.db.QueryRow(r.Context(), `
		SELECT EXISTS(
			SELECT 1 FROM bucket_access_tokens
			WHERE bucket_id = $1 AND token_hash = $2 AND revoked_at IS NULL AND expires_at > NOW()
		)
	`, bucketID, tokenHash).Scan(&valid)
	return err == nil && valid
}

func (h *Handler) loadAccessibleObject(r *http.Request, bucketID pgtype.UUID, key, versionText string) (Object, error) {
	var object Object
	var err error
	if versionText == "" {
		err = h.db.QueryRow(r.Context(), `
			SELECT id::text, object_key, version_number, size_bytes, content_type, COALESCE(checksum_sha256, ''), created_at, updated_at
			FROM objects WHERE bucket_id = $1 AND object_key = $2 AND is_latest AND status = 'available'
		`, bucketID, key).Scan(&object.ID, &object.Key, &object.Version, &object.SizeBytes, &object.ContentType, &object.Checksum, &object.CreatedAt, &object.UpdatedAt)
		return object, err
	}
	version, err := strconv.ParseInt(versionText, 10, 64)
	if err != nil || version < 1 {
		return Object{}, errInvalidAccessVersion
	}
	err = h.db.QueryRow(r.Context(), `
		SELECT id::text, object_key, version_number, size_bytes, content_type, COALESCE(checksum_sha256, ''), created_at, updated_at
		FROM objects WHERE bucket_id = $1 AND object_key = $2 AND version_number = $3 AND status = 'available'
	`, bucketID, key, version).Scan(&object.ID, &object.Key, &object.Version, &object.SizeBytes, &object.ContentType, &object.Checksum, &object.CreatedAt, &object.UpdatedAt)
	return object, err
}

func (h *Handler) listAccessibleObjects(w http.ResponseWriter, r *http.Request, bucketID pgtype.UUID) {
	limit := parseBoundedInt(r.URL.Query().Get("limit"), 50, 1, 100)
	offset := parseBoundedInt(r.URL.Query().Get("offset"), 0, 0, 1_000_000)
	prefix := r.URL.Query().Get("prefix")
	rows, err := h.db.Query(r.Context(), `
		SELECT id::text, object_key, version_number, size_bytes, content_type, COALESCE(checksum_sha256, ''), created_at, updated_at
		FROM objects WHERE bucket_id = $1 AND is_latest AND status = 'available' AND LEFT(object_key, length($2)) = $2
		ORDER BY object_key, id LIMIT $3 OFFSET $4
	`, bucketID, prefix, limit+1, offset)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list bucket objects"})
		return
	}
	defer rows.Close()
	objects := make([]Object, 0, limit)
	for rows.Next() {
		var item Object
		if err := scanObject(rows, &item); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list bucket objects"})
			return
		}
		objects = append(objects, item)
	}
	if err := rows.Err(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list bucket objects"})
		return
	}
	hasMore := len(objects) > limit
	if hasMore {
		objects = objects[:limit]
	}
	writeJSON(w, http.StatusOK, map[string]any{"objects": objects, "limit": limit, "offset": offset, "has_more": hasMore})
}
