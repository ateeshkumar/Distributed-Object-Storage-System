package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	defaultAppCredentialExpiryDays = 90
	maxAppCredentialExpiryDays     = 365
)

type appCredentialHandler struct {
	db                 *pgxpool.Pool
	maxActivePerBucket int
}

type appCredentialSummary struct {
	ID         string     `json:"id"`
	BucketID   string     `json:"bucket_id"`
	Name       string     `json:"name"`
	Actions    []string   `json:"actions"`
	CreatedAt  time.Time  `json:"created_at"`
	ExpiresAt  time.Time  `json:"expires_at"`
	LastUsedAt *time.Time `json:"last_used_at"`
	RotatedAt  *time.Time `json:"rotated_at"`
	RevokedAt  *time.Time `json:"revoked_at"`
}

type appCredentialSecretResponse struct {
	Credential appCredentialSummary `json:"credential"`
	Secret     string               `json:"secret"`
}

type createAppCredentialRequest struct {
	Name          string   `json:"name"`
	Actions       []string `json:"actions"`
	ExpiresInDays int      `json:"expires_in_days"`
}

type appCredentialPage struct {
	Credentials []appCredentialSummary `json:"credentials"`
	Limit       int                    `json:"limit"`
	Offset      int                    `json:"offset"`
	HasMore     bool                   `json:"has_more"`
	MaxActive   int                    `json:"max_active_per_bucket"`
	ActiveCount int                    `json:"active_count"`
}

type appCredentialAuditEvent struct {
	ID             string          `json:"id"`
	CredentialID   *string         `json:"credential_id"`
	CredentialName string          `json:"credential_name"`
	EventType      string          `json:"event_type"`
	Metadata       json.RawMessage `json:"metadata"`
	CreatedAt      time.Time       `json:"created_at"`
}

type appCredentialAuditPage struct {
	Events  []appCredentialAuditEvent `json:"events"`
	Limit   int                       `json:"limit"`
	Offset  int                       `json:"offset"`
	HasMore bool                      `json:"has_more"`
}

// RegisterAppCredentialRoutes adds user-session-only management endpoints.
// App secrets never authorize credential administration.
func RegisterAppCredentialRoutes(router chi.Router, db *pgxpool.Pool, maxActivePerBucket int) {
	h := &appCredentialHandler{db: db, maxActivePerBucket: maxActivePerBucket}
	router.Get("/api/v1/buckets/{id}/app-credentials", h.list)
	router.Post("/api/v1/buckets/{id}/app-credentials", h.create)
	router.Post("/api/v1/buckets/{id}/app-credentials/{credentialID}/rotate", h.rotate)
	router.Delete("/api/v1/buckets/{id}/app-credentials/{credentialID}", h.revoke)
	router.Get("/api/v1/buckets/{id}/app-credential-events", h.listEvents)
}

func (h *appCredentialHandler) create(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserUUID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseCredentialUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	var request createAppCredentialRequest
	if err := decodeJSON(w, r, &request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON request"})
		return
	}
	name := strings.TrimSpace(request.Name)
	if !validAppCredentialName(name) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name must contain 1-80 printable characters"})
		return
	}
	actions, valid := normalizeAppActions(request.Actions)
	if !valid {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "actions must contain one or more supported, unique permissions"})
		return
	}
	days := request.ExpiresInDays
	if days == 0 {
		days = defaultAppCredentialExpiryDays
	}
	if days < 1 || days > maxAppCredentialExpiryDays {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "expires_in_days must be between 1 and 365"})
		return
	}

	secret, secretHash, err := newAppCredentialSecret()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not generate app credential"})
		return
	}
	tx, err := h.db.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create app credential"})
		return
	}
	defer tx.Rollback(r.Context())
	var ownedBucket string
	if err := tx.QueryRow(r.Context(), `SELECT id::text FROM buckets WHERE id = $1 AND user_id = $2 FOR UPDATE`, bucketID, userID).Scan(&ownedBucket); errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create app credential"})
		return
	}
	var activeCount int
	if err := tx.QueryRow(r.Context(), `
		SELECT count(*) FROM app_credentials
		WHERE bucket_id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > NOW()
	`, bucketID, userID).Scan(&activeCount); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not check app credential limit"})
		return
	}
	if activeCount >= h.maxActivePerBucket {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "active app credential limit reached for this bucket"})
		return
	}
	credential, err := scanAppCredential(tx.QueryRow(r.Context(), `
		INSERT INTO app_credentials (bucket_id, user_id, name, secret_hash, actions, expires_at)
		VALUES ($1, $2, $3, $4, $5, NOW() + make_interval(days => $6))
		RETURNING id::text, bucket_id::text, name, actions, created_at, expires_at, last_used_at, rotated_at, revoked_at
	`, bucketID, userID, name, secretHash, actions, days))
	if err != nil {
		if isUniqueViolation(err) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "an active credential with that name already exists in this bucket"})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create app credential"})
		}
		return
	}
	metadata, _ := json.Marshal(map[string]any{"actions": actions, "expires_at": credential.ExpiresAt})
	if err := insertCredentialAudit(r, tx, credential, userID, "created", metadata); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not record app credential audit event"})
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create app credential"})
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusCreated, appCredentialSecretResponse{Credential: credential, Secret: secret})
}

func (h *appCredentialHandler) list(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserUUID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseCredentialUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	limit := parseCredentialPageInt(r.URL.Query().Get("limit"), 50, 1, 100)
	offset := parseCredentialPageInt(r.URL.Query().Get("offset"), 0, 0, 1_000_000)
	var owned bool
	if err := h.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM buckets WHERE id = $1 AND user_id = $2)", bucketID, userID).Scan(&owned); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list app credentials"})
		return
	}
	if !owned {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	var activeCount int
	if err := h.db.QueryRow(r.Context(), `
		SELECT count(*) FROM app_credentials
		WHERE bucket_id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > NOW()
	`, bucketID, userID).Scan(&activeCount); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list app credentials"})
		return
	}
	rows, err := h.db.Query(r.Context(), `
		SELECT id::text, bucket_id::text, name, actions, created_at, expires_at, last_used_at, rotated_at, revoked_at
		FROM app_credentials WHERE bucket_id = $1 AND user_id = $2
		ORDER BY (revoked_at IS NULL AND expires_at > NOW()) DESC, created_at DESC, id DESC LIMIT $3 OFFSET $4
	`, bucketID, userID, limit+1, offset)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list app credentials"})
		return
	}
	defer rows.Close()
	credentials := make([]appCredentialSummary, 0, limit)
	for rows.Next() {
		item, err := scanAppCredential(rows)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list app credentials"})
			return
		}
		credentials = append(credentials, item)
	}
	if err := rows.Err(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list app credentials"})
		return
	}
	hasMore := len(credentials) > limit
	if hasMore {
		credentials = credentials[:limit]
	}
	writeJSON(w, http.StatusOK, appCredentialPage{Credentials: credentials, Limit: limit, Offset: offset, HasMore: hasMore, MaxActive: h.maxActivePerBucket, ActiveCount: activeCount})
}

func (h *appCredentialHandler) rotate(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserUUID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseCredentialUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	credentialID, ok := parseCredentialUUID(chi.URLParam(r, "credentialID"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid credential id"})
		return
	}
	tx, err := h.db.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not rotate app credential"})
		return
	}
	defer tx.Rollback(r.Context())
	var name string
	var revokedAt *time.Time
	var expiresAt time.Time
	if err := tx.QueryRow(r.Context(), `
		SELECT name, expires_at, revoked_at FROM app_credentials
		WHERE id = $1 AND bucket_id = $2 AND user_id = $3 FOR UPDATE
	`, credentialID, bucketID, userID).Scan(&name, &expiresAt, &revokedAt); errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "app credential not found"})
		return
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not rotate app credential"})
		return
	}
	if revokedAt != nil || !expiresAt.After(time.Now()) {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "only active, unexpired credentials can be rotated"})
		return
	}
	secret, secretHash, err := newAppCredentialSecret()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not generate app credential"})
		return
	}
	credential, err := scanAppCredential(tx.QueryRow(r.Context(), `
		UPDATE app_credentials SET secret_hash = $4, rotated_at = NOW(), last_used_at = NULL
		WHERE id = $1 AND bucket_id = $2 AND user_id = $3
		RETURNING id::text, bucket_id::text, name, actions, created_at, expires_at, last_used_at, rotated_at, revoked_at
	`, credentialID, bucketID, userID, secretHash))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not rotate app credential"})
		return
	}
	metadata, _ := json.Marshal(map[string]any{"actions": credential.Actions, "expires_at": credential.ExpiresAt})
	if err := insertCredentialAudit(r, tx, credential, userID, "rotated", metadata); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not record app credential audit event"})
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not rotate app credential"})
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, appCredentialSecretResponse{Credential: credential, Secret: secret})
}

func (h *appCredentialHandler) revoke(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserUUID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseCredentialUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	credentialID, ok := parseCredentialUUID(chi.URLParam(r, "credentialID"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid credential id"})
		return
	}
	tx, err := h.db.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not revoke app credential"})
		return
	}
	defer tx.Rollback(r.Context())
	var summary appCredentialSummary
	if err := tx.QueryRow(r.Context(), `
		SELECT id::text, bucket_id::text, name, actions, created_at, expires_at, last_used_at, rotated_at, revoked_at
		FROM app_credentials WHERE id = $1 AND bucket_id = $2 AND user_id = $3 FOR UPDATE
	`, credentialID, bucketID, userID).Scan(&summary.ID, &summary.BucketID, &summary.Name, &summary.Actions, &summary.CreatedAt, &summary.ExpiresAt, &summary.LastUsedAt, &summary.RotatedAt, &summary.RevokedAt); errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "app credential not found"})
		return
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not revoke app credential"})
		return
	}
	if summary.RevokedAt == nil {
		if err := tx.QueryRow(r.Context(), `
			UPDATE app_credentials SET revoked_at = NOW()
			WHERE id = $1 AND bucket_id = $2 AND user_id = $3
			RETURNING revoked_at
		`, credentialID, bucketID, userID).Scan(&summary.RevokedAt); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not revoke app credential"})
			return
		}
		metadata, _ := json.Marshal(map[string]any{"actions": summary.Actions})
		if err := insertCredentialAudit(r, tx, summary, userID, "revoked", metadata); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not record app credential audit event"})
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not revoke app credential"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *appCredentialHandler) listEvents(w http.ResponseWriter, r *http.Request) {
	userID, ok := authenticatedUserUUID(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseCredentialUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	limit := parseCredentialPageInt(r.URL.Query().Get("limit"), 50, 1, 100)
	offset := parseCredentialPageInt(r.URL.Query().Get("offset"), 0, 0, 1_000_000)
	var owned bool
	if err := h.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM buckets WHERE id = $1 AND user_id = $2)", bucketID, userID).Scan(&owned); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list app credential events"})
		return
	}
	if !owned {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	rows, err := h.db.Query(r.Context(), `
		SELECT id::text, credential_id::text, credential_name, event_type, metadata, created_at
		FROM app_credential_audit_events WHERE bucket_id = $1 AND actor_user_id = $2
		ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4
	`, bucketID, userID, limit+1, offset)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list app credential events"})
		return
	}
	defer rows.Close()
	events := make([]appCredentialAuditEvent, 0, limit)
	for rows.Next() {
		var event appCredentialAuditEvent
		if err := rows.Scan(&event.ID, &event.CredentialID, &event.CredentialName, &event.EventType, &event.Metadata, &event.CreatedAt); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list app credential events"})
			return
		}
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list app credential events"})
		return
	}
	hasMore := len(events) > limit
	if hasMore {
		events = events[:limit]
	}
	writeJSON(w, http.StatusOK, appCredentialAuditPage{Events: events, Limit: limit, Offset: offset, HasMore: hasMore})
}

func authenticatedUserUUID(r *http.Request) (pgtype.UUID, bool) {
	text, ok := UserIDFromContext(r.Context())
	if !ok {
		return pgtype.UUID{}, false
	}
	return parseCredentialUUID(text)
}

func parseCredentialUUID(value string) (pgtype.UUID, bool) {
	var id pgtype.UUID
	if err := id.Scan(value); err != nil || !id.Valid {
		return pgtype.UUID{}, false
	}
	return id, true
}

func scanAppCredential(row interface{ Scan(...any) error }) (appCredentialSummary, error) {
	var credential appCredentialSummary
	err := row.Scan(&credential.ID, &credential.BucketID, &credential.Name, &credential.Actions, &credential.CreatedAt, &credential.ExpiresAt, &credential.LastUsedAt, &credential.RotatedAt, &credential.RevokedAt)
	return credential, err
}

func insertCredentialAudit(r *http.Request, tx pgx.Tx, credential appCredentialSummary, actorID pgtype.UUID, eventType string, metadata []byte) error {
	bucketID, ok := parseCredentialUUID(credential.BucketID)
	if !ok {
		return errors.New("invalid audit bucket id")
	}
	credentialID, ok := parseCredentialUUID(credential.ID)
	if !ok {
		return errors.New("invalid audit credential id")
	}
	_, err := tx.Exec(r.Context(), `
		INSERT INTO app_credential_audit_events (bucket_id, credential_id, credential_name, actor_user_id, event_type, metadata)
		VALUES ($1, $2, $3, $4, $5, $6::jsonb)
	`, bucketID, credentialID, credential.Name, actorID, eventType, string(metadata))
	return err
}

func newAppCredentialSecret() (string, string, error) {
	secretBytes := make([]byte, 32)
	if _, err := rand.Read(secretBytes); err != nil {
		return "", "", err
	}
	secret := "os_app_" + base64.RawURLEncoding.EncodeToString(secretBytes)
	digest := sha256.Sum256([]byte(secret))
	return secret, hex.EncodeToString(digest[:]), nil
}

func validAppCredentialName(name string) bool {
	if name == "" || utf8.RuneCountInString(name) > 80 || strings.TrimSpace(name) != name {
		return false
	}
	for _, character := range name {
		if !unicode.IsPrint(character) {
			return false
		}
	}
	return true
}

func normalizeAppActions(values []string) ([]string, bool) {
	allowed := map[string]struct{}{
		string(AppPermissionObjectsList): {}, string(AppPermissionObjectsRead): {},
		string(AppPermissionObjectsWrite): {}, string(AppPermissionObjectsDelete): {},
		string(AppPermissionUploadsMultipart): {},
	}
	if len(values) == 0 || len(values) > len(allowed) {
		return nil, false
	}
	seen := make(map[string]struct{}, len(values))
	for _, action := range values {
		if _, ok := allowed[action]; !ok {
			return nil, false
		}
		if _, duplicate := seen[action]; duplicate {
			return nil, false
		}
		seen[action] = struct{}{}
	}
	result := make([]string, 0, len(seen))
	for action := range seen {
		result = append(result, action)
	}
	sort.Strings(result)
	return result, true
}

func parseCredentialPageInt(value string, fallback, minimum, maximum int) int {
	if value == "" {
		return fallback
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed < minimum || parsed > maximum {
		return fallback
	}
	return parsed
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}
