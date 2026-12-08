package auth

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const appCredentialPrefix = "os_app_"

type appCredentialContextKey struct{}

type appCredentialPrincipal struct {
	ID       string
	BucketID string
	Actions  map[string]struct{}
}

type appCredentialRateWindow struct {
	start time.Time
	count int
}

// AppCredentialAuthenticator accepts session tokens or scoped app tokens for
// object and multipart routes. It does not wrap bucket administration routes.
type AppCredentialAuthenticator struct {
	db             *pgxpool.Pool
	requestsPerMin int
	mu             sync.Mutex
	windows        map[string]appCredentialRateWindow
	checks         uint64
}

func NewAppCredentialAuthenticator(db *pgxpool.Pool, requestsPerMinute int) *AppCredentialAuthenticator {
	return &AppCredentialAuthenticator{
		db:             db,
		requestsPerMin: requestsPerMinute,
		windows:        make(map[string]appCredentialRateWindow),
	}
}

func (a *AppCredentialAuthenticator) RequireUserOrApp(tokens *TokenManager) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			parts := strings.Fields(r.Header.Get("Authorization"))
			if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
				writeAuthError(w, http.StatusUnauthorized, "authentication required")
				return
			}
			bearer := parts[1]
			if !strings.HasPrefix(bearer, appCredentialPrefix) {
				userID, err := tokens.UserID(bearer)
				if err != nil {
					writeAuthError(w, http.StatusUnauthorized, "invalid or expired access token")
					return
				}
				ctx := context.WithValue(r.Context(), contextKey{}, userID)
				next.ServeHTTP(w, r.WithContext(ctx))
				return
			}

			principal, ownerID, ok := a.loadCredential(w, r, bearer)
			if !ok {
				return
			}
			action, allowedRoute := appRoutePermission(r)
			if !allowedRoute {
				writeAuthError(w, http.StatusForbidden, "app credentials cannot manage buckets or share links")
				return
			}
			if _, allowed := principal.Actions[action]; !allowed {
				writeAuthError(w, http.StatusForbidden, "app credential does not grant the required action")
				return
			}
			if status, message := a.checkResourceScope(r, principal, ownerID); status != 0 {
				writeAuthError(w, status, message)
				return
			}
			if !a.allowRequest(principal.ID, time.Now()) {
				w.Header().Set("Retry-After", "60")
				writeAuthError(w, http.StatusTooManyRequests, "app credential request rate limit exceeded")
				return
			}
			principalID, validID := parseCredentialUUID(principal.ID)
			if !validID {
				writeAuthError(w, http.StatusInternalServerError, "could not validate app credential")
				return
			}
			command, err := a.db.Exec(r.Context(), `
				UPDATE app_credentials SET last_used_at = NOW()
				WHERE id = $1 AND secret_hash = $2 AND revoked_at IS NULL AND expires_at > NOW()
			`, principalID, appCredentialSecretHash(bearer))
			if err != nil {
				writeAuthError(w, http.StatusInternalServerError, "could not validate app credential")
				return
			}
			if command.RowsAffected() != 1 {
				writeAuthError(w, http.StatusUnauthorized, "invalid or expired app credential")
				return
			}
			ctx := context.WithValue(r.Context(), contextKey{}, ownerID)
			ctx = context.WithValue(ctx, appCredentialContextKey{}, principal)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func AppCredentialFromContext(ctx context.Context) (AppCredentialGrant, bool) {
	principal, ok := ctx.Value(appCredentialContextKey{}).(appCredentialPrincipal)
	if !ok {
		return AppCredentialGrant{}, false
	}
	actions := make([]AppPermission, 0, len(principal.Actions))
	for action := range principal.Actions {
		actions = append(actions, AppPermission(action))
	}
	return AppCredentialGrant{BucketID: principal.BucketID, Actions: actions}, true
}

// AppCredentialAllowsBucket is used by body-scoped operations such as multipart initiation.
func AppCredentialAllowsBucket(ctx context.Context, bucketID string) bool {
	principal, ok := ctx.Value(appCredentialContextKey{}).(appCredentialPrincipal)
	if !ok {
		return true
	}
	return strings.EqualFold(principal.BucketID, bucketID)
}

func (a *AppCredentialAuthenticator) loadCredential(w http.ResponseWriter, r *http.Request, secret string) (appCredentialPrincipal, string, bool) {
	hash := appCredentialSecretHash(secret)
	var principal appCredentialPrincipal
	var actions []string
	var ownerID string
	err := a.db.QueryRow(r.Context(), `
		SELECT id::text, user_id::text, bucket_id::text, actions
		FROM app_credentials WHERE secret_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()
	`, hash).Scan(&principal.ID, &ownerID, &principal.BucketID, &actions)
	if errors.Is(err, pgx.ErrNoRows) {
		writeAuthError(w, http.StatusUnauthorized, "invalid or expired app credential")
		return appCredentialPrincipal{}, "", false
	}
	if err != nil {
		writeAuthError(w, http.StatusInternalServerError, "could not validate app credential")
		return appCredentialPrincipal{}, "", false
	}
	principal.Actions = make(map[string]struct{}, len(actions))
	for _, action := range actions {
		principal.Actions[action] = struct{}{}
	}
	return principal, ownerID, true
}

func appCredentialSecretHash(secret string) string {
	digest := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(digest[:])
}

func appRoutePermission(r *http.Request) (string, bool) {
	segments := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(segments) < 3 || segments[0] != "api" || segments[1] != "v1" {
		return "", false
	}
	method := r.Method
	switch {
	case segments[2] == "buckets" && len(segments) == 5 && segments[4] == "objects":
		if method == http.MethodPost {
			return string(AppPermissionObjectsWrite), true
		}
		if method == http.MethodGet {
			return string(AppPermissionObjectsList), true
		}
	case segments[2] == "buckets" && len(segments) == 6 && segments[4] == "objects" && segments[5] == "versions" && method == http.MethodGet:
		return string(AppPermissionObjectsList), true
	case segments[2] == "buckets" && len(segments) == 6 && segments[4] == "transfer-urls" && method == http.MethodPost:
		switch segments[5] {
		case "download":
			return string(AppPermissionObjectsRead), true
		case "upload":
			return string(AppPermissionObjectsWrite), true
		}
	case segments[2] == "objects" && (len(segments) == 4 || (len(segments) == 5 && segments[4] == "download")):
		if method == http.MethodGet {
			return string(AppPermissionObjectsRead), true
		}
		if method == http.MethodDelete && len(segments) == 4 {
			return string(AppPermissionObjectsDelete), true
		}
	case segments[2] == "uploads" && len(segments) == 3 && method == http.MethodPost:
		return string(AppPermissionUploadsMultipart), true
	case segments[2] == "uploads" && len(segments) == 4 && (method == http.MethodGet || method == http.MethodDelete):
		return string(AppPermissionUploadsMultipart), true
	case segments[2] == "uploads" && len(segments) == 5 && segments[4] == "complete" && method == http.MethodPost:
		return string(AppPermissionUploadsMultipart), true
	case segments[2] == "uploads" && len(segments) == 6 && segments[4] == "parts" && method == http.MethodPut:
		return string(AppPermissionUploadsMultipart), true
	}
	return "", false
}

func (a *AppCredentialAuthenticator) checkResourceScope(r *http.Request, principal appCredentialPrincipal, ownerID string) (int, string) {
	segments := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if segments[2] == "buckets" {
		bucketID := segments[3]
		if _, valid := parseCredentialUUID(bucketID); !valid {
			return 0, ""
		}
		if !strings.EqualFold(bucketID, principal.BucketID) {
			return http.StatusForbidden, "app credential is scoped to a different bucket"
		}
		return 0, ""
	}
	if segments[2] == "objects" {
		objectID, valid := parseCredentialUUID(segments[3])
		if !valid {
			return 0, ""
		}
		var bucketID, objectOwnerID string
		err := a.db.QueryRow(r.Context(), `
			SELECT o.bucket_id::text, b.user_id::text
			FROM objects o JOIN buckets b ON b.id = o.bucket_id WHERE o.id = $1
		`, objectID).Scan(&bucketID, &objectOwnerID)
		if errors.Is(err, pgx.ErrNoRows) {
			return http.StatusNotFound, "object not found"
		}
		if err != nil {
			return http.StatusInternalServerError, "could not verify app credential scope"
		}
		if objectOwnerID != ownerID {
			return http.StatusNotFound, "object not found"
		}
		if !strings.EqualFold(bucketID, principal.BucketID) {
			return http.StatusForbidden, "app credential is scoped to a different bucket"
		}
		return 0, ""
	}
	if segments[2] == "uploads" && len(segments) >= 4 {
		uploadID, valid := parseCredentialUUID(segments[3])
		if !valid {
			return 0, ""
		}
		ownerUUID, valid := parseCredentialUUID(ownerID)
		if !valid {
			return http.StatusInternalServerError, "could not verify app credential scope"
		}
		var bucketID string
		err := a.db.QueryRow(r.Context(), `
			SELECT bucket_id::text FROM multipart_uploads WHERE id = $1 AND user_id = $2
		`, uploadID, ownerUUID).Scan(&bucketID)
		if errors.Is(err, pgx.ErrNoRows) {
			return http.StatusNotFound, "upload not found"
		}
		if err != nil {
			return http.StatusInternalServerError, "could not verify app credential scope"
		}
		if !strings.EqualFold(bucketID, principal.BucketID) {
			return http.StatusForbidden, "app credential is scoped to a different bucket"
		}
	}
	return 0, ""
}

func (a *AppCredentialAuthenticator) allowRequest(credentialID string, now time.Time) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	windowStart := now.Truncate(time.Minute)
	window := a.windows[credentialID]
	if !window.start.Equal(windowStart) {
		window = appCredentialRateWindow{start: windowStart}
	}
	if window.count >= a.requestsPerMin {
		return false
	}
	window.count++
	a.windows[credentialID] = window
	a.checks++
	if a.checks%1024 == 0 {
		for id, candidate := range a.windows {
			if candidate.start.Before(windowStart) {
				delete(a.windows, id)
			}
		}
	}
	return true
}
