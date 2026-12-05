package auth

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-webauthn/webauthn/protocol"
	wa "github.com/go-webauthn/webauthn/webauthn"
)

type passkeyUser struct {
	ID          string
	Email       string
	Credentials []wa.Credential
}

func (u passkeyUser) WebAuthnID() []byte                   { return []byte(u.ID) }
func (u passkeyUser) WebAuthnName() string                 { return u.Email }
func (u passkeyUser) WebAuthnDisplayName() string          { return u.Email }
func (u passkeyUser) WebAuthnCredentials() []wa.Credential { return u.Credentials }

type passkeyCeremonyResponse struct {
	ChallengeID string `json:"challenge_id"`
	Options     any    `json:"options"`
}

type passkeyRegistrationOptionsRequest struct {
	Name string `json:"name"`
}

type passkeyListItem struct {
	ID        string     `json:"id"`
	Name      string     `json:"name"`
	CreatedAt time.Time  `json:"created_at"`
	LastUsed  *time.Time `json:"last_used_at"`
}

func (h *Handler) RegisterPasskeyLoginRoutes(router chi.Router) {
	router.Post("/api/v1/auth/passkeys/login/options", h.passkeyLoginOptions)
	router.Post("/api/v1/auth/passkeys/login/{challengeID}", h.passkeyLogin)
}

func (h *Handler) RegisterProtectedPasskeyRoutes(router chi.Router) {
	router.Get("/api/v1/auth/passkeys", h.listPasskeys)
	router.Post("/api/v1/auth/passkeys/register/options", h.passkeyRegistrationOptions)
	router.Post("/api/v1/auth/passkeys/register/{challengeID}", h.registerPasskey)
	router.Delete("/api/v1/auth/passkeys/{credentialID}", h.deletePasskey)
}

func (h *Handler) passkeyLoginOptions(w http.ResponseWriter, r *http.Request) {
	options, session, err := h.webAuthn.BeginDiscoverableLogin(wa.WithUserVerification(protocol.VerificationRequired))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not start passkey sign-in"})
		return
	}
	challengeID, err := h.savePasskeyCeremony(r.Context(), "", "login", "", session)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not start passkey sign-in"})
		return
	}
	writeJSON(w, http.StatusOK, passkeyCeremonyResponse{ChallengeID: challengeID, Options: options})
}

func (h *Handler) passkeyLogin(w http.ResponseWriter, r *http.Request) {
	session, _, _, err := h.consumePasskeyCeremony(r.Context(), chi.URLParam(r, "challengeID"), "login", "")
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "passkey sign-in expired or invalid; try again"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	account, credential, err := h.webAuthn.FinishPasskeyLogin(func(credentialID, userHandle []byte) (wa.User, error) {
		user, err := h.loadPasskeyUserByCredentialID(r.Context(), credentialID)
		if err != nil {
			return nil, err
		}
		if string(user.WebAuthnID()) != string(userHandle) {
			return nil, errors.New("passkey user handle does not match its owner")
		}
		return user, nil
	}, session, r)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "passkey sign-in failed"})
		return
	}
	user, ok := account.(passkeyUser)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "passkey sign-in failed"})
		return
	}
	if err := h.saveUpdatedPasskey(r.Context(), user.ID, credential); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not finish passkey sign-in"})
		return
	}
	h.writeSession(w, http.StatusOK, User{ID: user.ID, Email: user.Email})
}

func (h *Handler) passkeyRegistrationOptions(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	var request passkeyRegistrationOptionsRequest
	if err := decodeJSON(w, r, &request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON request"})
		return
	}
	name := strings.TrimSpace(request.Name)
	if name == "" {
		name = "This device"
	}
	if len(name) > 80 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "passkey name must be 80 characters or fewer"})
		return
	}
	user, err := h.loadPasskeyUserByID(r.Context(), userID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not load account"})
		return
	}
	options, session, err := h.webAuthn.BeginRegistration(
		user,
		wa.WithAuthenticatorSelection(protocol.AuthenticatorSelection{
			AuthenticatorAttachment: protocol.Platform,
			UserVerification:        protocol.VerificationRequired,
		}),
		wa.WithResidentKeyRequirement(protocol.ResidentKeyRequirementRequired),
	)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "this device could not start passkey setup"})
		return
	}
	challengeID, err := h.savePasskeyCeremony(r.Context(), user.ID, "registration", name, session)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not start passkey setup"})
		return
	}
	writeJSON(w, http.StatusOK, passkeyCeremonyResponse{ChallengeID: challengeID, Options: options})
}

func (h *Handler) registerPasskey(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	session, _, name, err := h.consumePasskeyCeremony(r.Context(), chi.URLParam(r, "challengeID"), "registration", userID)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "passkey setup expired or invalid; try again"})
		return
	}
	user, err := h.loadPasskeyUserByID(r.Context(), userID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not load account"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	credential, err := h.webAuthn.FinishRegistration(user, session, r)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "passkey setup failed"})
		return
	}
	data, err := json.Marshal(credential)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not save passkey"})
		return
	}
	_, err = h.db.Exec(r.Context(), `
		INSERT INTO webauthn_credentials (user_id, credential_id, credential_data, name)
		VALUES ($1, $2, $3, $4)
	`, user.ID, credential.ID, string(data), name)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "this passkey is already registered or could not be saved"})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"status": "created"})
}

func (h *Handler) listPasskeys(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	rows, err := h.db.Query(r.Context(), `
		SELECT credential_id, name, created_at, last_used_at
		FROM webauthn_credentials
		WHERE user_id = $1
		ORDER BY created_at DESC
	`, userID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list passkeys"})
		return
	}
	defer rows.Close()
	passkeys := make([]passkeyListItem, 0)
	for rows.Next() {
		var credentialID []byte
		var item passkeyListItem
		if err := rows.Scan(&credentialID, &item.Name, &item.CreatedAt, &item.LastUsed); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list passkeys"})
			return
		}
		item.ID = base64.RawURLEncoding.EncodeToString(credentialID)
		passkeys = append(passkeys, item)
	}
	if err := rows.Err(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list passkeys"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"passkeys": passkeys})
}

func (h *Handler) deletePasskey(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	credentialID, err := base64.RawURLEncoding.DecodeString(chi.URLParam(r, "credentialID"))
	if err != nil || len(credentialID) == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "passkey not found"})
		return
	}
	result, err := h.db.Exec(r.Context(), `DELETE FROM webauthn_credentials WHERE user_id = $1 AND credential_id = $2`, userID, credentialID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not remove passkey"})
		return
	}
	if result.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "passkey not found"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) loadPasskeyUserByID(ctx context.Context, userID string) (passkeyUser, error) {
	var user passkeyUser
	if err := h.db.QueryRow(ctx, `SELECT id::text, email FROM users WHERE id = $1`, userID).Scan(&user.ID, &user.Email); err != nil {
		return passkeyUser{}, err
	}
	return h.loadPasskeyCredentials(ctx, user)
}

func (h *Handler) loadPasskeyUserByCredentialID(ctx context.Context, credentialID []byte) (passkeyUser, error) {
	var user passkeyUser
	if err := h.db.QueryRow(ctx, `
		SELECT users.id::text, users.email
		FROM users JOIN webauthn_credentials ON webauthn_credentials.user_id = users.id
		WHERE webauthn_credentials.credential_id = $1
	`, credentialID).Scan(&user.ID, &user.Email); err != nil {
		return passkeyUser{}, err
	}
	return h.loadPasskeyCredentials(ctx, user)
}

func (h *Handler) loadPasskeyCredentials(ctx context.Context, user passkeyUser) (passkeyUser, error) {
	rows, err := h.db.Query(ctx, `SELECT credential_data FROM webauthn_credentials WHERE user_id = $1`, user.ID)
	if err != nil {
		return passkeyUser{}, err
	}
	defer rows.Close()
	user.Credentials = make([]wa.Credential, 0)
	for rows.Next() {
		var data []byte
		var credential wa.Credential
		if err := rows.Scan(&data); err != nil {
			return passkeyUser{}, err
		}
		if err := json.Unmarshal(data, &credential); err != nil {
			return passkeyUser{}, err
		}
		user.Credentials = append(user.Credentials, credential)
	}
	if err := rows.Err(); err != nil {
		return passkeyUser{}, err
	}
	return user, nil
}

func (h *Handler) savePasskeyCeremony(ctx context.Context, userID, purpose, name string, session *wa.SessionData) (string, error) {
	data, err := json.Marshal(session)
	if err != nil {
		return "", err
	}
	_, _ = h.db.Exec(ctx, `DELETE FROM webauthn_ceremonies WHERE expires_at <= NOW()`)
	var id string
	err = h.db.QueryRow(ctx, `
		INSERT INTO webauthn_ceremonies (user_id, purpose, relying_party_id, session_data, credential_name, expires_at)
		VALUES (NULLIF($1, '')::uuid, $2, $3, $4, $5, NOW() + INTERVAL '5 minutes')
		RETURNING id::text
	`, userID, purpose, h.rpID, string(data), name).Scan(&id)
	return id, err
}

func (h *Handler) consumePasskeyCeremony(ctx context.Context, id, purpose, expectedUserID string) (wa.SessionData, string, string, error) {
	var userID, name string
	var data []byte
	err := h.db.QueryRow(ctx, `
		DELETE FROM webauthn_ceremonies
		WHERE id::text = $1 AND purpose = $2 AND relying_party_id = $3
		  AND ($4 = '' OR user_id::text = $4) AND expires_at > NOW()
		RETURNING COALESCE(user_id::text, ''), credential_name, session_data
	`, id, purpose, h.rpID, expectedUserID).Scan(&userID, &name, &data)
	if err != nil {
		return wa.SessionData{}, "", "", err
	}
	var session wa.SessionData
	if err := json.Unmarshal(data, &session); err != nil {
		return wa.SessionData{}, "", "", err
	}
	return session, userID, name, nil
}

func (h *Handler) saveUpdatedPasskey(ctx context.Context, userID string, credential *wa.Credential) error {
	data, err := json.Marshal(credential)
	if err != nil {
		return err
	}
	_, err = h.db.Exec(ctx, `
		UPDATE webauthn_credentials
		SET credential_data = $1, last_used_at = NOW()
		WHERE user_id = $2 AND credential_id = $3
	`, string(data), userID, credential.ID)
	return err
}
