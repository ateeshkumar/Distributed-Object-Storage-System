package bucket

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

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
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	QuotaBytes *int64    `json:"quota_bytes"`
	CreatedAt  time.Time `json:"created_at"`
}

func RegisterRoutes(router chi.Router, db *pgxpool.Pool) {
	handler := &Handler{db: db}
	router.Get("/api/v1/buckets", handler.list)
	router.Post("/api/v1/buckets", handler.create)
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
		RETURNING id::text, name, quota_bytes, created_at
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
		SELECT id::text, name, quota_bytes, created_at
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
	if err := row.Scan(&item.ID, &item.Name, &quota, &item.CreatedAt); err != nil {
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
