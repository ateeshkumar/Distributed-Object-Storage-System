package storage

import (
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type heartbeatRequest struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	URL           string `json:"url"`
	CapacityBytes int64  `json:"capacity_bytes"`
	UsedBytes     int64  `json:"used_bytes"`
}

type NodeStatus struct {
	ID                   string     `json:"id"`
	Name                 string     `json:"name"`
	URL                  string     `json:"url"`
	Status               string     `json:"status"`
	CapacityBytes        int64      `json:"capacity_bytes"`
	UsedBytes            int64      `json:"used_bytes"`
	ReplicaCount         int64      `json:"replica_count"`
	FailedReplicaCount   int64      `json:"failed_replica_count"`
	VerificationDueCount int64      `json:"verification_due_count"`
	LastHeartbeat        *time.Time `json:"last_heartbeat"`
}

func RegisterHeartbeatRoute(router chi.Router, db *pgxpool.Pool, internalToken string) {
	router.With(requireInternalToken(internalToken)).Post("/internal/v1/nodes/heartbeat", heartbeatHandler(db))
}

func RegisterMonitoringRoutes(router chi.Router, db *pgxpool.Pool, replicationFactor int) {
	router.Get("/api/v1/nodes", listNodesHandler(db))
	router.Get("/api/v1/monitoring/health", monitoringHealthHandler(db, replicationFactor))
}

func constantTimeTokenEqual(value, expected string) bool {
	got, want := []byte(value), []byte(expected)
	return len(got) == len(want) && subtle.ConstantTimeCompare(got, want) == 1
}

func requireInternalToken(secret string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !constantTimeTokenEqual(r.Header.Get("X-Internal-Token"), secret) {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "internal authentication required"})
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func heartbeatHandler(db *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var request heartbeatRequest
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&request); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid heartbeat"})
			return
		}
		parsedURL, err := url.Parse(strings.TrimSpace(request.URL))
		if request.ID == "" || strings.TrimSpace(request.Name) == "" || err != nil || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") || parsedURL.Host == "" || request.CapacityBytes < 1 || request.UsedBytes < 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid storage node details"})
			return
		}
		if request.UsedBytes > request.CapacityBytes {
			request.UsedBytes = request.CapacityBytes
		}
		var nodeID pgtype.UUID
		if err := nodeID.Scan(request.ID); err != nil || !nodeID.Valid {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid storage node id"})
			return
		}
		_, err = db.Exec(r.Context(), `
			INSERT INTO storage_nodes (id, name, base_url, capacity_bytes, used_bytes, status, last_heartbeat)
			VALUES ($1, $2, $3, $4, $5, 'healthy', NOW())
			ON CONFLICT (id) DO UPDATE SET
				name = EXCLUDED.name,
				base_url = EXCLUDED.base_url,
				capacity_bytes = EXCLUDED.capacity_bytes,
				used_bytes = EXCLUDED.used_bytes,
				status = 'healthy',
				last_heartbeat = NOW(),
				updated_at = NOW()
		`, nodeID, request.Name, strings.TrimRight(request.URL, "/"), request.CapacityBytes, request.UsedBytes)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not record node heartbeat"})
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func listNodesHandler(db *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := db.Query(r.Context(), `
			SELECT id::text, name, base_url, capacity_bytes, used_bytes,
				CASE WHEN last_heartbeat > NOW() - INTERVAL '30 seconds' THEN status ELSE 'offline' END,
				last_heartbeat,
				(SELECT COUNT(*) FROM chunk_replicas cr WHERE cr.node_id = storage_nodes.id AND cr.state = 'available'),
				(SELECT COUNT(*) FROM chunk_replicas cr WHERE cr.node_id = storage_nodes.id AND cr.state = 'failed'),
				(SELECT COUNT(*) FROM chunk_replicas cr WHERE cr.node_id = storage_nodes.id AND cr.state = 'available'
				 AND (cr.verified_at IS NULL OR cr.verified_at < NOW() - INTERVAL '24 hours'))
			FROM storage_nodes ORDER BY name
		`)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list storage nodes"})
			return
		}
		defer rows.Close()
		nodes := make([]NodeStatus, 0)
		for rows.Next() {
			var node NodeStatus
			if err := rows.Scan(&node.ID, &node.Name, &node.URL, &node.CapacityBytes, &node.UsedBytes, &node.Status, &node.LastHeartbeat, &node.ReplicaCount, &node.FailedReplicaCount, &node.VerificationDueCount); err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list storage nodes"})
				return
			}
			nodes = append(nodes, node)
		}
		if err := rows.Err(); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list storage nodes"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"nodes": nodes})
	}
}

func monitoringHealthHandler(db *pgxpool.Pool, replicationFactor int) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var databaseOK bool
		if err := db.QueryRow(r.Context(), "SELECT TRUE").Scan(&databaseOK); err != nil || !databaseOK {
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{"status": "degraded", "database": "unavailable"})
			return
		}
		var healthyNodes, underReplicated int
		if err := db.QueryRow(r.Context(), `SELECT COUNT(*) FROM storage_nodes WHERE status = 'healthy' AND last_heartbeat > NOW() - INTERVAL '30 seconds'`).Scan(&healthyNodes); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read monitoring state"})
			return
		}
		if err := db.QueryRow(r.Context(), `
			SELECT COUNT(*) FROM chunks c
			WHERE c.state = 'available' AND (
				SELECT COUNT(*) FROM chunk_replicas cr
				JOIN storage_nodes n ON n.id = cr.node_id
				WHERE cr.chunk_id = c.id AND cr.state = 'available'
				  AND n.status = 'healthy' AND n.last_heartbeat > NOW() - INTERVAL '30 seconds'
			) < $1
		`, replicationFactor).Scan(&underReplicated); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read monitoring state"})
			return
		}
		status := "ready"
		if healthyNodes < replicationFactor || underReplicated > 0 {
			status = "degraded"
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"status": status, "database": "ready", "healthy_nodes": healthyNodes,
			"under_replicated_chunks": underReplicated,
		})
	}
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
