package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"

	"Backend/internal/accesspolicy"
)

type API struct {
	Port                            string
	DatabaseURL                     string
	JWTSecret                       string
	WebAuthnRPID                    string
	WebAuthnOrigin                  string
	APIAllowedOrigins               []string
	InternalToken                   string
	StorageTempDir                  string
	MaxObjectBytes                  int64
	MaxPartBytes                    int64
	ChunkBytes                      int64
	ReplicationFactor               int
	AppCredentialMaxActivePerBucket int
	AppCredentialRequestsPerMinute  int
	TransferSigningSecret           string
	SignedTransferMaxTTLSeconds     int
	PublicAPIBaseURL                string
}

func LoadAPI() (API, error) {
	var apiAllowedOrigins []string
	if rawOrigins := strings.TrimSpace(os.Getenv("API_ALLOWED_ORIGINS")); rawOrigins != "" {
		var err error
		apiAllowedOrigins, err = accesspolicy.NormalizeOrigins(strings.Split(rawOrigins, ","))
		if err != nil {
			return API{}, fmt.Errorf("API_ALLOWED_ORIGINS: %w", err)
		}
	}
	cfg := API{
		Port:                  value("PORT", "8080"),
		DatabaseURL:           strings.TrimSpace(os.Getenv("DATABASE_URL")),
		JWTSecret:             strings.TrimSpace(os.Getenv("JWT_SECRET")),
		WebAuthnRPID:          value("WEBAUTHN_RP_ID", "localhost"),
		WebAuthnOrigin:        value("WEBAUTHN_ORIGIN", "http://localhost:5173"),
		APIAllowedOrigins:     apiAllowedOrigins,
		InternalToken:         strings.TrimSpace(os.Getenv("INTERNAL_TOKEN")),
		StorageTempDir:        value("STORAGE_TEMP_DIR", os.TempDir()),
		TransferSigningSecret: strings.TrimSpace(os.Getenv("TRANSFER_SIGNING_SECRET")),
		PublicAPIBaseURL:      strings.TrimRight(value("PUBLIC_API_BASE_URL", "http://localhost:28080"), "/"),
	}
	var err error
	if cfg.MaxObjectBytes, err = int64Value("MAX_OBJECT_BYTES", 10<<30); err != nil {
		return API{}, err
	}
	if cfg.MaxPartBytes, err = int64Value("MAX_PART_BYTES", 64<<20); err != nil {
		return API{}, err
	}
	if cfg.ChunkBytes, err = int64Value("CHUNK_BYTES", 8<<20); err != nil {
		return API{}, err
	}
	if cfg.ReplicationFactor, err = intValue("REPLICATION_FACTOR", 2); err != nil {
		return API{}, err
	}
	if cfg.AppCredentialMaxActivePerBucket, err = intValue("APP_CREDENTIAL_MAX_ACTIVE_PER_BUCKET", 10); err != nil {
		return API{}, err
	}
	if cfg.AppCredentialRequestsPerMinute, err = intValue("APP_CREDENTIAL_REQUESTS_PER_MINUTE", 120); err != nil {
		return API{}, err
	}
	if cfg.SignedTransferMaxTTLSeconds, err = intValue("SIGNED_TRANSFER_MAX_TTL_SECONDS", 900); err != nil {
		return API{}, err
	}
	if cfg.DatabaseURL == "" {
		return API{}, errors.New("DATABASE_URL is required")
	}
	if len([]byte(cfg.JWTSecret)) < 32 {
		return API{}, errors.New("JWT_SECRET must be at least 32 bytes")
	}
	if len(cfg.InternalToken) < 32 {
		return API{}, errors.New("INTERNAL_TOKEN must be at least 32 bytes")
	}
	if len(cfg.TransferSigningSecret) < 32 {
		return API{}, errors.New("TRANSFER_SIGNING_SECRET must be at least 32 bytes")
	}
	if cfg.SignedTransferMaxTTLSeconds < 60 || cfg.SignedTransferMaxTTLSeconds > 3600 {
		return API{}, errors.New("SIGNED_TRANSFER_MAX_TTL_SECONDS must be between 60 and 3600")
	}
	if cfg.MaxObjectBytes < 1 || cfg.MaxPartBytes < 1 || cfg.ChunkBytes < 1 || cfg.ChunkBytes > cfg.MaxPartBytes {
		return API{}, errors.New("storage size limits must be positive and CHUNK_BYTES cannot exceed MAX_PART_BYTES")
	}
	if cfg.ReplicationFactor < 1 || cfg.ReplicationFactor > 16 {
		return API{}, errors.New("REPLICATION_FACTOR must be between 1 and 16")
	}
	if cfg.AppCredentialMaxActivePerBucket < 1 || cfg.AppCredentialMaxActivePerBucket > 1000 {
		return API{}, errors.New("APP_CREDENTIAL_MAX_ACTIVE_PER_BUCKET must be between 1 and 1000")
	}
	if cfg.AppCredentialRequestsPerMinute < 1 || cfg.AppCredentialRequestsPerMinute > 100000 {
		return API{}, errors.New("APP_CREDENTIAL_REQUESTS_PER_MINUTE must be between 1 and 100000")
	}
	publicAPIURL, urlErr := url.Parse(cfg.PublicAPIBaseURL)
	if urlErr != nil || publicAPIURL.Host == "" || publicAPIURL.User != nil || (publicAPIURL.Scheme != "http" && publicAPIURL.Scheme != "https") || publicAPIURL.RawQuery != "" || publicAPIURL.Fragment != "" {
		return API{}, errors.New("PUBLIC_API_BASE_URL must start with http:// or https://")
	}
	return cfg, nil
}

func value(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func int64Value(key string, fallback int64) (int64, error) {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.ParseInt(value, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("%s must be an integer: %w", key, err)
	}
	return parsed, nil
}

func intValue(key string, fallback int) (int, error) {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil {
		return 0, fmt.Errorf("%s must be an integer: %w", key, err)
	}
	return parsed, nil
}
