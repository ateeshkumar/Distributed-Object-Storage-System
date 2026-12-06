package bucket

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"Backend/internal/accesspolicy"
	"Backend/internal/auth"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	bucketNamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`)
	uuidPattern       = regexp.MustCompile(`(?i)^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$`)
)

type Handler struct {
	db *pgxpool.Pool
}

type createRequest struct {
	Name       string `json:"name"`
	QuotaBytes *int64 `json:"quota_bytes"`
}

type bucketResponse struct {
	ID             string    `json:"id"`
	Name           string    `json:"name"`
	QuotaBytes     *int64    `json:"quota_bytes"`
	AccessMode     string    `json:"access_mode"`
	AllowedOrigins []string  `json:"allowed_origins"`
	CreatedAt      time.Time `json:"created_at"`
}

type accessPolicyRequest struct {
	AccessMode     string   `json:"access_mode"`
	AllowedOrigins []string `json:"allowed_origins"`
}

func RegisterRoutes(router chi.Router, db *pgxpool.Pool) {
	handler := &Handler{db: db}
	router.Get("/api/v1/buckets", handler.list)
	router.Post("/api/v1/buckets", handler.create)
	router.Put("/api/v1/buckets/{id}/access", handler.updateAccess)
	router.Post("/api/v1/buckets/{id}/access-tokens", handler.createAccessToken)
	router.Delete("/api/v1/buckets/{id}/access-tokens", handler.revokeAccessTokens)
	router.Delete("/api/v1/buckets/{id}", handler.delete)
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}

	var request createRequest
	if err := decodeJSON(w, r, &request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON request"})
		return
	}
	if !validBucketName(request.Name) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name must be 3-63 lowercase letters, numbers, dots, or hyphens; it must start and end with a letter or number"})
		return
	}
	if request.QuotaBytes != nil && *request.QuotaBytes < 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "quota_bytes cannot be negative"})
		return
	}

	var quota any
	if request.QuotaBytes != nil {
		quota = *request.QuotaBytes
	}

	created, err := scanBucket(h.db.QueryRow(r.Context(), `
		INSERT INTO buckets (user_id, name, quota_bytes)
		VALUES ($1, $2, $3)
		ON CONFLICT (user_id, name) DO NOTHING
		RETURNING id::text, name, quota_bytes, access_mode, allowed_origins, created_at
	`, userID, request.Name, quota))
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "a bucket with that name already exists"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create bucket"})
		return
	}

	writeJSON(w, http.StatusCreated, created)
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}

	rows, err := h.db.Query(r.Context(), `
		SELECT id::text, name, quota_bytes, access_mode, allowed_origins, created_at
		FROM buckets
		WHERE user_id = $1
		ORDER BY created_at DESC, name ASC
	`, userID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list buckets"})
		return
	}
	defer rows.Close()

	buckets := make([]bucketResponse, 0)
	for rows.Next() {
		item, err := scanBucket(rows)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list buckets"})
			return
		}
		buckets = append(buckets, item)
	}
	if err := rows.Err(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list buckets"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"buckets": buckets})
}

func (h *Handler) updateAccess(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	var request accessPolicyRequest
	if err := decodeJSON(w, r, &request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid access policy request"})
		return
	}
	if request.AccessMode != "private" && request.AccessMode != "public" && request.AccessMode != "protected" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "access_mode must be private, public, or protected"})
		return
	}
	origins, err := accesspolicy.NormalizeOrigins(request.AllowedOrigins)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	tx, err := h.db.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not update bucket access"})
		return
	}
	defer tx.Rollback(r.Context())
	var oldMode string
	err = tx.QueryRow(r.Context(), "SELECT access_mode FROM buckets WHERE id = $1 AND user_id = $2 FOR UPDATE", bucketID, userID).Scan(&oldMode)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not update bucket access"})
		return
	}
	updated, err := scanBucket(tx.QueryRow(r.Context(), `
		UPDATE buckets SET access_mode = $3, allowed_origins = $4
		WHERE id = $1 AND user_id = $2
		RETURNING id::text, name, quota_bytes, access_mode, allowed_origins, created_at
	`, bucketID, userID, request.AccessMode, origins))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not update bucket access"})
		return
	}
	if oldMode != request.AccessMode || request.AccessMode == "private" {
		if _, err := tx.Exec(r.Context(), "UPDATE bucket_access_tokens SET revoked_at = NOW() WHERE bucket_id = $1 AND revoked_at IS NULL", bucketID); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not rotate bucket access tokens"})
			return
		}
	}
	if oldMode != request.AccessMode || request.AccessMode == "private" {
		if _, err := tx.Exec(r.Context(), "UPDATE object_shares SET revoked_at = NOW() WHERE bucket_id = $1 AND revoked_at IS NULL", bucketID); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not rotate public share links"})
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not update bucket access"})
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (h *Handler) createAccessToken(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	tx, err := h.db.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create bucket access token"})
		return
	}
	defer tx.Rollback(r.Context())
	var accessMode string
	err = tx.QueryRow(r.Context(), "SELECT access_mode FROM buckets WHERE id = $1 AND user_id = $2 FOR SHARE", bucketID, userID).Scan(&accessMode)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create bucket access token"})
		return
	}
	if accessMode != "protected" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "set the bucket access mode to protected before creating a token"})
		return
	}

	bytes := make([]byte, 32)
	if _, err := rand.Read(bytes); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create bucket access token"})
		return
	}
	token := base64.RawURLEncoding.EncodeToString(bytes)
	digest := sha256.Sum256([]byte(token))
	tokenHash := hex.EncodeToString(digest[:])
	var expiresAt time.Time
	err = tx.QueryRow(r.Context(), `
		INSERT INTO bucket_access_tokens (bucket_id, token_hash, created_by, expires_at)
		VALUES ($1, $2, $3, NOW() + INTERVAL '30 days')
		RETURNING expires_at
	`, bucketID, tokenHash, userID).Scan(&expiresAt)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create bucket access token"})
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create bucket access token"})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"token": token, "expires_at": expiresAt})
}

func (h *Handler) revokeAccessTokens(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	var owned bool
	if err := h.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM buckets WHERE id = $1 AND user_id = $2)", bucketID, userID).Scan(&owned); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not revoke bucket access tokens"})
		return
	}
	if !owned {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	tag, err := h.db.Exec(r.Context(), "UPDATE bucket_access_tokens SET revoked_at = NOW() WHERE bucket_id = $1 AND revoked_at IS NULL", bucketID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not revoke bucket access tokens"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"revoked": tag.RowsAffected()})
}

func (h *Handler) delete(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}

	bucketIDText := chi.URLParam(r, "id")
	if !uuidPattern.MatchString(bucketIDText) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	bucketID, ok := parseUUID(bucketIDText)
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}

	var deletedID string
	err := h.db.QueryRow(r.Context(), `
		DELETE FROM buckets AS b
		WHERE b.id = $1
		  AND b.user_id = $2
		  AND NOT EXISTS (
			SELECT 1 FROM objects AS o WHERE o.bucket_id = b.id
		  )
		RETURNING b.id::text
	`, bucketID, userID).Scan(&deletedID)
	if err == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not delete bucket"})
		return
	}

	var owned bool
	if err := h.db.QueryRow(r.Context(), `
		SELECT EXISTS (
			SELECT 1 FROM buckets WHERE id = $1 AND user_id = $2
		)
	`, bucketID, userID).Scan(&owned); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not delete bucket"})
		return
	}
	if !owned {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}

	writeJSON(w, http.StatusConflict, map[string]string{"error": "bucket must be empty before it can be deleted"})
}

func authenticatedUserID(r *http.Request) (pgtype.UUID, bool) {
	text, ok := auth.UserIDFromContext(r.Context())
	if !ok {
		return pgtype.UUID{}, false
	}
	return parseUUID(text)
}

func parseUUID(text string) (pgtype.UUID, bool) {
	var id pgtype.UUID
	if err := id.Scan(text); err != nil || !id.Valid {
		return pgtype.UUID{}, false
	}
	return id, true
}

func validBucketName(name string) bool {
	if !bucketNamePattern.MatchString(name) {
		return false
	}
	return !strings.Contains(name, "..") && !strings.Contains(name, ".-") && !strings.Contains(name, "-.")
}

func scanBucket(row interface{ Scan(...any) error }) (bucketResponse, error) {
	var item bucketResponse
	var quota pgtype.Int8
	if err := row.Scan(&item.ID, &item.Name, &quota, &item.AccessMode, &item.AllowedOrigins, &item.CreatedAt); err != nil {
		return bucketResponse{}, err
	}
	if quota.Valid {
		value := quota.Int64
		item.QuotaBytes = &value
	}
	return item, nil
}

func decodeJSON(w http.ResponseWriter, r *http.Request, destination any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		if err == nil {
			return errors.New("request body must contain one JSON value")
		}
		return err
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
