package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"Backend/internal/accesspolicy"
	"Backend/internal/auth"
	"Backend/internal/bucket"
	"Backend/internal/config"
	"Backend/internal/metadata"
	"Backend/internal/monitoring"
	"Backend/internal/object"
	"Backend/internal/storage"
	"Backend/internal/transfer"
	"Backend/internal/upload"
	"Backend/migrations"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-webauthn/webauthn/protocol"
	wa "github.com/go-webauthn/webauthn/webauthn"
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	cfg, err := config.LoadAPI()
	if err != nil {
		return err
	}
	tokenManager, err := auth.NewTokenManager(cfg.JWTSecret)
	if err != nil {
		return err
	}
	webAuthn, err := wa.New(&wa.Config{
		RPDisplayName: "ObjectStore",
		RPID:          cfg.WebAuthnRPID,
		RPOrigins:     []string{cfg.WebAuthnOrigin},
		AuthenticatorSelection: protocol.AuthenticatorSelection{
			AuthenticatorAttachment: protocol.Platform,
			UserVerification:        protocol.VerificationRequired,
		},
	})
	if err != nil {
		return fmt.Errorf("configure WebAuthn: %w", err)
	}

	startupCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	dbPool, err := metadata.OpenPool(startupCtx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("connect to postgres: %w", err)
	}
	defer dbPool.Close()

	if err := migrations.Apply(startupCtx, dbPool); err != nil {
		return fmt.Errorf("apply database migrations: %w", err)
	}
	if err := object.CleanupTempDirectories(cfg.StorageTempDir); err != nil {
		return err
	}
	storageService := storage.NewService(dbPool, cfg.InternalToken, cfg.ReplicationFactor)
	transferManager := transfer.NewManager(dbPool, cfg.TransferSigningSecret, cfg.PublicAPIBaseURL, cfg.SignedTransferMaxTTLSeconds, cfg.MaxObjectBytes)
	metrics := monitoring.New()

	router := chi.NewRouter()
	router.Use(middleware.RequestID)
	router.Use(transfer.RedactTokenForLogging)
	router.Use(middleware.Logger)
	router.Use(transfer.RestoreTokenPath)
	router.Use(middleware.Recoverer)
	router.Use(metrics.Middleware)
	router.Use(apiCORSMiddleware(cfg.APIAllowedOrigins))

	router.Get("/api/v1/health", healthHandler)
	router.Get("/api/v1/ready", readinessHandler(dbPool))
	router.Get("/metrics", metrics.Handler())
	storage.RegisterHeartbeatRoute(router, dbPool, cfg.InternalToken)
	object.RegisterPublicRoutes(router, dbPool, storageService)
	authHandler := auth.NewHandler(dbPool, tokenManager, webAuthn, cfg.WebAuthnRPID)
	authHandler.RegisterRoutes(router)
	appCredentialAuth := auth.NewAppCredentialAuthenticator(dbPool, cfg.AppCredentialRequestsPerMinute)
	router.Group(func(protected chi.Router) {
		protected.Use(tokenManager.RequireAuth)
		authHandler.RegisterProtectedPasskeyRoutes(protected)
		auth.RegisterAppCredentialRoutes(protected, dbPool, cfg.AppCredentialMaxActivePerBucket)
		bucket.RegisterRoutes(protected, dbPool)
		storage.RegisterMonitoringRoutes(protected, dbPool, cfg.ReplicationFactor)
	})
	var objectHandler *object.Handler
	router.Group(func(dataPlane chi.Router) {
		dataPlane.Use(appCredentialAuth.RequireUserOrApp(tokenManager))
		objectHandler = object.RegisterRoutes(dataPlane, dbPool, storageService, cfg.StorageTempDir, cfg.MaxObjectBytes, cfg.ChunkBytes)
		transferManager.RegisterIssueRoutes(dataPlane)
		upload.RegisterRoutes(dataPlane, dbPool, storageService, cfg.StorageTempDir, cfg.MaxPartBytes, cfg.MaxObjectBytes)
	})
	transferManager.RegisterPublicRoutes(router, objectHandler.DownloadSigned, objectHandler.UploadSigned)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go maintenanceLoop(ctx, dbPool, storageService)

	server := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       90 * time.Second,
	}
	serverErrors := make(chan error, 1)
	go func() { serverErrors <- server.ListenAndServe() }()
	log.Printf("API listening on http://localhost:%s (replication factor %d)", cfg.Port, cfg.ReplicationFactor)
	select {
	case err := <-serverErrors:
		if !errors.Is(err, http.ErrServerClosed) {
			return fmt.Errorf("start API server: %w", err)
		}
	case <-ctx.Done():
		shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer shutdownCancel()
		if err := server.Shutdown(shutdownCtx); err != nil {
			return fmt.Errorf("shut down API server: %w", err)
		}
		if err := <-serverErrors; err != nil && !errors.Is(err, http.ErrServerClosed) {
			return fmt.Errorf("stop API server: %w", err)
		}
	}
	return nil
}

// apiCORSMiddleware enables the separately hosted browser console to call the
// owner and authenticated API routes. Public reads, share links, and signed
// transfers keep their resource-specific CORS policies.
func apiCORSMiddleware(allowedOrigins []string) func(http.Handler) http.Handler {
	allowed := make(map[string]struct{}, len(allowedOrigins))
	for _, origin := range allowedOrigins {
		allowed[origin] = struct{}{}
	}

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			path := r.URL.Path
			if isResourceCorsPath(path) {
				next.ServeHTTP(w, r)
				return
			}

			origin := r.Header.Get("Origin")
			normalizedOrigin, err := accesspolicy.NormalizeOrigin(origin)
			if _, ok := allowed[normalizedOrigin]; err != nil || !ok {
				next.ServeHTTP(w, r)
				return
			}

			w.Header().Add("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Accept, Authorization, Content-Type, Range, X-Bucket-Token, X-Checksum-SHA256")
			w.Header().Set("Access-Control-Expose-Headers", "Accept-Ranges, Content-Length, Content-Range, ETag, X-Checksum-SHA256, X-Object-Id")
			w.Header().Set("Access-Control-Max-Age", "600")

			if r.Method == http.MethodOptions && strings.HasPrefix(path, "/api/v1/") {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func isResourceCorsPath(path string) bool {
	for _, prefix := range []string{"/api/v1/access", "/api/v1/shared", "/api/v1/transfers"} {
		if path == prefix || strings.HasPrefix(path, prefix+"/") {
			return true
		}
	}
	return false
}

func maintenanceLoop(ctx context.Context, dbPool *pgxpool.Pool, storageService *storage.Service) {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		maintenanceCtx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		if err := storageService.RepairOnce(maintenanceCtx); err != nil {
			log.Printf("storage repair pass: %v", err)
		}
		if err := storageService.VerifyStaleReplicasOnce(maintenanceCtx); err != nil {
			log.Printf("storage integrity pass: %v", err)
		}
		if err := storageService.SweepGarbageOnce(maintenanceCtx); err != nil {
			log.Printf("storage cleanup pass: %v", err)
		}
		if err := upload.CleanupExpired(maintenanceCtx, dbPool); err != nil {
			log.Printf("upload cleanup pass: %v", err)
		}
		if err := object.CleanupAbandoned(maintenanceCtx, dbPool); err != nil {
			log.Printf("abandoned object cleanup pass: %v", err)
		}
		if err := transfer.CleanupExpired(maintenanceCtx, dbPool); err != nil {
			log.Printf("signed transfer cleanup pass: %v", err)
		}
		cancel()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func healthHandler(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func readinessHandler(dbPool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), time.Second)
		defer cancel()

		if err := dbPool.Ping(ctx); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "not_ready"})
			return
		}

		writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
	}
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("write JSON response: %v", err)
	}
}
