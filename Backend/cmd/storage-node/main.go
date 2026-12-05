package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"Backend/internal/chunk"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	cfg := chunk.Config{
		ID:            strings.TrimSpace(os.Getenv("NODE_ID")),
		Name:          strings.TrimSpace(os.Getenv("NODE_NAME")),
		URL:           strings.TrimRight(strings.TrimSpace(os.Getenv("NODE_URL")), "/"),
		DataDir:       env("DATA_DIR", "/data"),
		InternalToken: strings.TrimSpace(os.Getenv("INTERNAL_TOKEN")),
		CapacityBytes: intEnv("NODE_CAPACITY_BYTES", 100<<30),
		MaxChunkBytes: intEnv("MAX_CHUNK_BYTES", 64<<20),
	}
	node, err := chunk.New(cfg)
	if err != nil {
		return err
	}
	listenAddr := env("LISTEN_ADDR", ":9090")
	server := &http.Server{
		Addr:              listenAddr,
		Handler:           node.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       90 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go heartbeatLoop(ctx, node, env("API_HEARTBEAT_URL", "http://api:8080/internal/v1/nodes/heartbeat"), cfg.InternalToken, time.Duration(intEnv("HEARTBEAT_INTERVAL_SECONDS", 10))*time.Second)
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdownCtx)
	}()
	log.Printf("storage node %s listening on %s, data directory %s", cfg.Name, listenAddr, cfg.DataDir)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("run storage node: %w", err)
	}
	return nil
}

func heartbeatLoop(ctx context.Context, node *chunk.Node, endpoint, token string, interval time.Duration) {
	if interval < time.Second {
		interval = 10 * time.Second
	}
	client := &http.Client{Timeout: 5 * time.Second}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		sendHeartbeat(ctx, client, node, endpoint, token)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func sendHeartbeat(ctx context.Context, client *http.Client, node *chunk.Node, endpoint, token string) {
	stats, err := node.StatsData()
	if err != nil {
		log.Printf("read node storage stats: %v", err)
		return
	}
	payload, err := json.Marshal(stats)
	if err != nil {
		log.Printf("encode node heartbeat: %v", err)
		return
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		log.Printf("create node heartbeat: %v", err)
		return
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Internal-Token", token)
	response, err := client.Do(request)
	if err != nil {
		log.Printf("send node heartbeat: %v", err)
		return
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusNoContent {
		log.Printf("node heartbeat returned HTTP %d", response.StatusCode)
	}
}

func env(name, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}

func intEnv(name string, fallback int64) int64 {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return fallback
	}
	parsed, err := strconv.ParseInt(value, 10, 64)
	if err != nil || parsed < 1 {
		log.Fatalf("%s must be a positive integer", name)
	}
	return parsed
}
