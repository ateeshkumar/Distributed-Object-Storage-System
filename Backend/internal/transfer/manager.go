package transfer

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strings"
	"time"

	"Backend/internal/auth"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

const defaultTTLSeconds = 300

type Claims struct {
	ID             string `json:"jti"`
	UserID         string `json:"sub"`
	BucketID       string `json:"bucket_id"`
	Key            string `json:"key"`
	Method         string `json:"method"`
	Version        *int64 `json:"version,omitempty"`
	ExpiresAt      int64  `json:"exp"`
	SizeBytes      *int64 `json:"size_bytes,omitempty"`
	ContentType    string `json:"content_type,omitempty"`
	ChecksumSHA256 string `json:"checksum_sha256,omitempty"`
}

type issueRequest struct {
	Key              string `json:"key"`
	Version          *int64 `json:"version,omitempty"`
	ExpiresInSeconds int    `json:"expires_in_seconds,omitempty"`
	SizeBytes        *int64 `json:"size_bytes,omitempty"`
	ContentType      string `json:"content_type,omitempty"`
	ChecksumSHA256   string `json:"checksum_sha256,omitempty"`
}

type issueResponse struct {
	URL       string            `json:"url"`
	Method    string            `json:"method"`
	ExpiresAt time.Time         `json:"expires_at"`
	Headers   map[string]string `json:"headers"`
	SingleUse bool              `json:"single_use"`
}

type TransferFunc func(http.ResponseWriter, *http.Request, Claims)

type Manager struct {
	db             *pgxpool.Pool
	secret         []byte
	publicBaseURL  string
	maxTTLSeconds  int
	maxObjectBytes int64
}

type logSafePathKey struct{}

// RedactTokenForLogging prevents bearer transfer tokens from appearing in the
// standard request logger's URL field while preserving the route for handlers.
func RedactTokenForLogging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/v1/transfers/") {
			next.ServeHTTP(w, r)
			return
		}
		originalPath, originalRequestURI, originalQuery := r.URL.Path, r.RequestURI, r.URL.RawQuery
		redacted := r.Clone(context.WithValue(r.Context(), logSafePathKey{}, []string{originalPath, originalRequestURI, originalQuery}))
		redactedURL := *r.URL
		redacted.URL = &redactedURL
		redacted.URL.Path = "/api/v1/transfers/[REDACTED]"
		redacted.URL.RawPath = ""
		redacted.URL.RawQuery = ""
		redacted.RequestURI = redacted.URL.RequestURI()
		next.ServeHTTP(w, redacted)
	})
}

// RestoreTokenPath runs after the logger and before route matching.
func RestoreTokenPath(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		original, ok := r.Context().Value(logSafePathKey{}).([]string)
		if !ok || len(original) != 3 {
			next.ServeHTTP(w, r)
			return
		}
		restored := r.Clone(r.Context())
		restoredURL := *r.URL
		restored.URL = &restoredURL
		restored.URL.Path = original[0]
		restored.URL.RawQuery = original[2]
		restored.RequestURI = original[1]
		next.ServeHTTP(w, restored)
	})
}

func NewManager(db *pgxpool.Pool, secret, publicBaseURL string, maxTTLSeconds int, maxObjectBytes int64) *Manager {
	return &Manager{db: db, secret: []byte(secret), publicBaseURL: strings.TrimRight(publicBaseURL, "/"), maxTTLSeconds: maxTTLSeconds, maxObjectBytes: maxObjectBytes}
}

func (m *Manager) RegisterIssueRoutes(router chi.Router) {
	router.Post("/api/v1/buckets/{bucketID}/transfer-urls/download", m.issueDownload)
	router.Post("/api/v1/buckets/{bucketID}/transfer-urls/upload", m.issueUpload)
}

func (m *Manager) RegisterPublicRoutes(router chi.Router, download, upload TransferFunc) {
	router.Get("/api/v1/transfers/{token}", func(w http.ResponseWriter, r *http.Request) { m.use(w, r, download, upload) })
	router.Put("/api/v1/transfers/{token}", func(w http.ResponseWriter, r *http.Request) { m.use(w, r, download, upload) })
	router.Options("/api/v1/transfers/{token}", func(w http.ResponseWriter, r *http.Request) { m.preflight(w, r) })
}

func (m *Manager) issueDownload(w http.ResponseWriter, r *http.Request) {
	m.issue(w, r, http.MethodGet)
}
func (m *Manager) issueUpload(w http.ResponseWriter, r *http.Request) { m.issue(w, r, http.MethodPut) }

func (m *Manager) issue(w http.ResponseWriter, r *http.Request, method string) {
	userID, ok := auth.UserIDFromContext(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID := chi.URLParam(r, "bucketID")
	bucketUUID, ok := parseUUID(bucketID)
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	userUUID, ok := parseUUID(userID)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid authenticated user"})
		return
	}
	if grant, exists := auth.AppCredentialFromContext(r.Context()); exists && (!strings.EqualFold(grant.BucketID, bucketID) || !hasAction(grant, method)) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "app credential does not grant this transfer operation"})
		return
	}
	var ownsBucket bool
	if err := m.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM buckets WHERE id = $1 AND user_id = $2)", bucketUUID, userUUID).Scan(&ownsBucket); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not verify bucket ownership"})
		return
	}
	if !ownsBucket {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	var request issueRequest
	if err := decodeJSON(w, r, &request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON request"})
		return
	}
	if request.Key == "" || len([]byte(request.Key)) > 1024 || strings.ContainsRune(request.Key, '\x00') {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "key is required and must be at most 1024 bytes"})
		return
	}
	if request.Version != nil && (method != http.MethodGet || *request.Version < 1) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "version must be positive and is only valid for downloads"})
		return
	}
	if request.SizeBytes != nil && (*request.SizeBytes < 0 || *request.SizeBytes > m.maxObjectBytes) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "size_bytes is outside the configured object limit"})
		return
	}
	contentType := ""
	if request.ContentType != "" {
		parsed, _, err := mime.ParseMediaType(request.ContentType)
		if err != nil || parsed == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "content_type must be a valid media type"})
			return
		}
		contentType = parsed
	}
	checksum := request.ChecksumSHA256
	if checksum != "" {
		decoded, err := hex.DecodeString(checksum)
		if len(checksum) != sha256.Size*2 || err != nil || hex.EncodeToString(decoded) != checksum {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "checksum_sha256 must be 64 lowercase hexadecimal characters"})
			return
		}
	}
	claims := Claims{UserID: userID, BucketID: bucketID, Key: request.Key, Method: method}
	if method == http.MethodGet {
		var version, size int64
		var checksumActual, typeActual string
		var err error
		if request.Version == nil {
			err = m.db.QueryRow(r.Context(), `SELECT version_number, size_bytes, checksum_sha256, content_type FROM objects WHERE bucket_id=$1 AND object_key=$2 AND is_latest AND status='available'`, bucketUUID, request.Key).Scan(&version, &size, &checksumActual, &typeActual)
		} else {
			err = m.db.QueryRow(r.Context(), `SELECT version_number, size_bytes, checksum_sha256, content_type FROM objects WHERE bucket_id=$1 AND object_key=$2 AND version_number=$3 AND status='available'`, bucketUUID, request.Key, *request.Version).Scan(&version, &size, &checksumActual, &typeActual)
		}
		if errors.Is(err, pgx.ErrNoRows) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "object version not found"})
			return
		}
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not issue download URL"})
			return
		}
		if request.SizeBytes != nil && *request.SizeBytes != size || contentType != "" && contentType != typeActual || checksum != "" && checksum != checksumActual {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "requested constraints do not match the selected object version"})
			return
		}
		claims.Version, claims.SizeBytes, claims.ContentType, claims.ChecksumSHA256 = &version, &size, typeActual, checksumActual
	} else {
		claims.SizeBytes, claims.ContentType, claims.ChecksumSHA256 = request.SizeBytes, contentType, checksum
	}
	m.signAndRespond(w, r, claims, request.ExpiresInSeconds)
}

func (m *Manager) signAndRespond(w http.ResponseWriter, r *http.Request, claims Claims, requestedTTL int) {
	ttl := requestedTTL
	if ttl == 0 {
		ttl = defaultTTLSeconds
		if ttl > m.maxTTLSeconds {
			ttl = m.maxTTLSeconds
		}
	}
	if ttl < 1 || ttl > m.maxTTLSeconds {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("expires_in_seconds must be between 1 and %d", m.maxTTLSeconds)})
		return
	}
	randomID := make([]byte, 32)
	if _, err := rand.Read(randomID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not issue transfer URL"})
		return
	}
	claims.ID = base64.RawURLEncoding.EncodeToString(randomID)
	issuedAt := time.Now().UTC()
	expiresAt := time.Unix(issuedAt.Unix()+int64(ttl), 0).UTC()
	claims.ExpiresAt = expiresAt.Unix()
	if claims.Method == http.MethodPut {
		if _, err := m.db.Exec(r.Context(), "INSERT INTO signed_transfer_nonces (id, expires_at) VALUES ($1, $2)", claims.ID, expiresAt); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not issue transfer URL"})
			return
		}
	}
	token, err := m.sign(claims)
	if err != nil {
		if claims.Method == http.MethodPut {
			_, _ = m.db.Exec(r.Context(), "DELETE FROM signed_transfer_nonces WHERE id = $1", claims.ID)
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not issue transfer URL"})
		return
	}
	headers := make(map[string]string)
	if claims.Method == http.MethodPut {
		if claims.ContentType != "" {
			headers["Content-Type"] = claims.ContentType
		}
		if claims.ChecksumSHA256 != "" {
			headers["X-Checksum-SHA256"] = claims.ChecksumSHA256
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusCreated, issueResponse{URL: m.publicBaseURL + "/api/v1/transfers/" + token, Method: claims.Method, ExpiresAt: expiresAt, Headers: headers, SingleUse: claims.Method == http.MethodPut})
}

func (m *Manager) use(w http.ResponseWriter, r *http.Request, download, upload TransferFunc) {
	claims, err := m.verify(chi.URLParam(r, "token"))
	if err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "invalid transfer URL"})
		return
	}
	if time.Now().Unix() >= claims.ExpiresAt {
		writeJSON(w, http.StatusGone, map[string]string{"error": "transfer URL has expired"})
		return
	}
	if r.URL.RawQuery != "" || r.Method != claims.Method {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "transfer URL is bound to a different request"})
		return
	}
	if !m.applyCORS(w, r, claims) {
		return
	}
	w.Header().Set("Referrer-Policy", "no-referrer")
	if claims.Method == http.MethodPut {
		if claims.SizeBytes != nil && r.ContentLength >= 0 && r.ContentLength != *claims.SizeBytes {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Content-Length does not match the signed transfer"})
			return
		}
		if claims.ContentType != "" && normalizeContentType(r.Header.Get("Content-Type")) != claims.ContentType {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "Content-Type does not match the signed transfer"})
			return
		}
		if claims.ChecksumSHA256 != "" && r.Header.Get("X-Checksum-SHA256") != claims.ChecksumSHA256 {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "X-Checksum-SHA256 does not match the signed transfer"})
			return
		}
		command, err := m.db.Exec(r.Context(), "UPDATE signed_transfer_nonces SET consumed_at=NOW() WHERE id=$1 AND consumed_at IS NULL AND expires_at>NOW()", claims.ID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not validate transfer URL"})
			return
		}
		if command.RowsAffected() != 1 {
			writeJSON(w, http.StatusGone, map[string]string{"error": "upload transfer URL has already been used or expired"})
			return
		}
		if upload == nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "signed upload handler is unavailable"})
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		upload(w, r, claims)
		return
	}
	if download == nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "signed download handler is unavailable"})
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	download(w, r, claims)
}

func (m *Manager) preflight(w http.ResponseWriter, r *http.Request) {
	claims, err := m.verify(chi.URLParam(r, "token"))
	if err != nil || time.Now().Unix() >= claims.ExpiresAt {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "invalid or expired transfer URL"})
		return
	}
	if r.URL.RawQuery != "" || r.Header.Get("Access-Control-Request-Method") != claims.Method {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "preflight method does not match the transfer URL"})
		return
	}
	if !m.applyCORS(w, r, claims) {
		return
	}
	w.Header().Set("Access-Control-Allow-Methods", claims.Method+", OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Accept, Content-Type, Range, X-Checksum-SHA256")
	w.Header().Set("Access-Control-Max-Age", "300")
	w.WriteHeader(http.StatusNoContent)
}

func (m *Manager) applyCORS(w http.ResponseWriter, r *http.Request, claims Claims) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	bucketID, ok := parseUUID(claims.BucketID)
	userID, userOK := parseUUID(claims.UserID)
	if !ok || !userOK {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "invalid transfer scope"})
		return false
	}
	var origins []string
	err := m.db.QueryRow(r.Context(), "SELECT allowed_origins FROM buckets WHERE id=$1 AND user_id=$2", bucketID, userID).Scan(&origins)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return false
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not verify transfer origin"})
		return false
	}
	allowed := len(origins) == 0
	for _, allowedOrigin := range origins {
		if allowedOrigin == origin {
			allowed = true
			break
		}
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin is not allowed for this bucket"})
		return false
	}
	w.Header().Add("Vary", "Origin")
	if len(origins) == 0 {
		w.Header().Set("Access-Control-Allow-Origin", "*")
	} else {
		w.Header().Set("Access-Control-Allow-Origin", origin)
	}
	w.Header().Set("Access-Control-Expose-Headers", "Accept-Ranges, Content-Range, ETag, X-Checksum-SHA256, X-Object-Id")
	return true
}

func (m *Manager) sign(claims Claims) (string, error) {
	payload, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	encoded := base64.RawURLEncoding.EncodeToString(payload)
	mac := hmac.New(sha256.New, m.secret)
	_, _ = mac.Write([]byte(encoded))
	return encoded + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}

func (m *Manager) verify(token string) (Claims, error) {
	if len(token) > 8192 {
		return Claims{}, errors.New("signed transfer token is too long")
	}
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return Claims{}, errors.New("malformed signed transfer")
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return Claims{}, errors.New("malformed signature")
	}
	mac := hmac.New(sha256.New, m.secret)
	_, _ = mac.Write([]byte(parts[0]))
	if !hmac.Equal(signature, mac.Sum(nil)) {
		return Claims{}, errors.New("invalid signature")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return Claims{}, errors.New("malformed payload")
	}
	var claims Claims
	if err := json.Unmarshal(payload, &claims); err != nil || claims.ID == "" || claims.UserID == "" || claims.Key == "" || claims.Method != http.MethodGet && claims.Method != http.MethodPut {
		return Claims{}, errors.New("invalid claims")
	}
	return claims, nil
}

func CleanupExpired(ctx context.Context, db *pgxpool.Pool) error {
	_, err := db.Exec(ctx, "DELETE FROM signed_transfer_nonces WHERE expires_at <= NOW()")
	return err
}

func hasAction(grant auth.AppCredentialGrant, method string) bool {
	wanted := auth.AppPermissionObjectsRead
	if method == http.MethodPut {
		wanted = auth.AppPermissionObjectsWrite
	}
	for _, action := range grant.Actions {
		if action == wanted {
			return true
		}
	}
	return false
}

func decodeJSON(w http.ResponseWriter, r *http.Request, value any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	decoder := json.NewDecoder(r.Body)
	if err := decoder.Decode(value); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		return errors.New("request must contain one JSON value")
	}
	return nil
}

func normalizeContentType(value string) string {
	parsed, _, err := mime.ParseMediaType(value)
	if err != nil || parsed == "" {
		return "application/octet-stream"
	}
	return parsed
}

func parseUUID(value string) (pgtype.UUID, bool) {
	var parsed pgtype.UUID
	if err := parsed.Scan(value); err != nil || !parsed.Valid {
		return pgtype.UUID{}, false
	}
	return parsed, true
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
