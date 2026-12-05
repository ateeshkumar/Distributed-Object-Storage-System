package config

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
)

type API struct {
	Port              string
	DatabaseURL       string
	JWTSecret         string
	WebAuthnRPID      string
	WebAuthnOrigin    string
	InternalToken     string
	StorageTempDir    string
	MaxObjectBytes    int64
	MaxPartBytes      int64
	ChunkBytes        int64
	ReplicationFactor int
}

func LoadAPI() (API, error) {
	cfg := API{
		Port:           value("PORT", "8080"),
		DatabaseURL:    strings.TrimSpace(os.Getenv("DATABASE_URL")),
		JWTSecret:      strings.TrimSpace(os.Getenv("JWT_SECRET")),
		WebAuthnRPID:   value("WEBAUTHN_RP_ID", "localhost"),
		WebAuthnOrigin: value("WEBAUTHN_ORIGIN", "http://localhost:5173"),
		InternalToken:  strings.TrimSpace(os.Getenv("INTERNAL_TOKEN")),
		StorageTempDir: value("STORAGE_TEMP_DIR", os.TempDir()),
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
	if cfg.DatabaseURL == "" {
		return API{}, errors.New("DATABASE_URL is required")
	}
	if len([]byte(cfg.JWTSecret)) < 32 {
		return API{}, errors.New("JWT_SECRET must be at least 32 bytes")
	}
	if len(cfg.InternalToken) < 32 {
		return API{}, errors.New("INTERNAL_TOKEN must be at least 32 bytes")
	}
	if cfg.MaxObjectBytes < 1 || cfg.MaxPartBytes < 1 || cfg.ChunkBytes < 1 || cfg.ChunkBytes > cfg.MaxPartBytes {
		return API{}, errors.New("storage size limits must be positive and CHUNK_BYTES cannot exceed MAX_PART_BYTES")
	}
	if cfg.ReplicationFactor < 1 || cfg.ReplicationFactor > 16 {
		return API{}, errors.New("REPLICATION_FACTOR must be between 1 and 16")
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
