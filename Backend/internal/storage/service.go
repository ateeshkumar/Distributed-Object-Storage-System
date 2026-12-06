package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Service struct {
	db     *pgxpool.Pool
	client *http.Client
	token  string
	factor int
}

type node struct {
	id            string
	name          string
	url           string
	capacityBytes int64
	usedBytes     int64
}

type ReplicaStatus struct {
	NodeID string
	URL    string
	Name   string
}

func NewService(db *pgxpool.Pool, internalToken string, replicationFactor int) *Service {
	transport := &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: 3 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		ResponseHeaderTimeout: 30 * time.Second,
		IdleConnTimeout:       90 * time.Second,
		MaxIdleConnsPerHost:   16,
	}
	return &Service{db: db, client: &http.Client{Transport: transport}, token: internalToken, factor: replicationFactor}
}

func (s *Service) ReplicationFactor() int { return s.factor }

func (s *Service) StoreFile(ctx context.Context, checksum string, size int64, path string) (string, error) {
	var chunkID string
	err := s.db.QueryRow(ctx, `
		INSERT INTO chunks (checksum_sha256, size_bytes, storage_key, state)
		VALUES ($1, $2, $1, 'available')
		ON CONFLICT (checksum_sha256, size_bytes) DO UPDATE SET last_used_at = NOW()
		WHERE chunks.state = 'available'
		RETURNING id::text
	`, checksum, size).Scan(&chunkID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errors.New("chunk cleanup is in progress; retry the upload")
	}
	if err != nil {
		return "", fmt.Errorf("create chunk metadata: %w", err)
	}
	if err := s.ensureReplicas(ctx, chunkID, checksum, size, path); err != nil {
		return "", err
	}
	return chunkID, nil
}

func (s *Service) ensureReplicas(ctx context.Context, chunkID, checksum string, size int64, path string) error {
	chunkUUID, err := uuidValue(chunkID)
	if err != nil {
		return fmt.Errorf("parse chunk id: %w", err)
	}
	var count int
	err = s.db.QueryRow(ctx, `
		SELECT COUNT(*) FROM chunk_replicas cr
		JOIN storage_nodes n ON n.id = cr.node_id
		WHERE cr.chunk_id = $1 AND cr.state = 'available'
		  AND n.status = 'healthy' AND n.last_heartbeat > NOW() - INTERVAL '30 seconds'
	`, chunkUUID).Scan(&count)
	if err != nil {
		return fmt.Errorf("count healthy chunk replicas: %w", err)
	}
	if count >= s.factor {
		return nil
	}
	targets, err := s.targets(ctx, chunkUUID, size)
	if err != nil {
		return err
	}
	for _, target := range targets {
		nodeUUID, err := uuidValue(target.id)
		if err != nil {
			return fmt.Errorf("parse node id: %w", err)
		}
		file, err := os.Open(path)
		if err != nil {
			return fmt.Errorf("open chunk for replication: %w", err)
		}
		replicated := s.putChunk(ctx, target, checksum, size, file)
		_ = file.Close()
		if replicated != nil {
			continue
		}
		_, err = s.db.Exec(ctx, `
			INSERT INTO chunk_replicas (chunk_id, node_id, state, verified_at)
			VALUES ($1, $2, 'available', NOW())
			ON CONFLICT (chunk_id, node_id) DO UPDATE
			SET state = 'available', verified_at = NOW()
		`, chunkUUID, nodeUUID)
		if err != nil {
			return fmt.Errorf("record chunk replica: %w", err)
		}
		count++
		if count >= s.factor {
			return nil
		}
	}
	return fmt.Errorf("chunk durability requires %d healthy replicas; only %d could be written", s.factor, count)
}

func (s *Service) targets(ctx context.Context, chunkID pgtype.UUID, size int64) ([]node, error) {
	rows, err := s.db.Query(ctx, `
		SELECT n.id::text, n.name, n.base_url, n.capacity_bytes, n.used_bytes
		FROM storage_nodes n
		WHERE n.status = 'healthy'
		  AND n.last_heartbeat > NOW() - INTERVAL '30 seconds'
		  AND n.capacity_bytes - n.used_bytes >= $2
		  AND NOT EXISTS (
			SELECT 1 FROM chunk_replicas cr
			WHERE cr.chunk_id = $1 AND cr.node_id = n.id
			  AND cr.state = 'available'
			  AND n.last_heartbeat > NOW() - INTERVAL '30 seconds'
		  )
		ORDER BY (n.capacity_bytes - n.used_bytes) DESC, md5(n.id::text || $1::text)
	`, chunkID, size)
	if err != nil {
		return nil, fmt.Errorf("select storage nodes: %w", err)
	}
	defer rows.Close()
	targets := make([]node, 0)
	for rows.Next() {
		var item node
		if err := rows.Scan(&item.id, &item.name, &item.url, &item.capacityBytes, &item.usedBytes); err != nil {
			return nil, fmt.Errorf("read storage node: %w", err)
		}
		targets = append(targets, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read storage nodes: %w", err)
	}
	return targets, nil
}

func (s *Service) putChunk(ctx context.Context, target node, checksum string, size int64, body io.Reader) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodPut, target.url+"/internal/v1/chunks/"+checksum, body)
	if err != nil {
		return err
	}
	request.ContentLength = size
	request.Header.Set("X-Internal-Token", s.token)
	request.Header.Set("Content-Type", "application/octet-stream")
	response, err := s.client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
	if response.StatusCode != http.StatusCreated && response.StatusCode != http.StatusNoContent {
		return fmt.Errorf("storage node %s returned HTTP %d for chunk write", target.name, response.StatusCode)
	}
	return nil
}

func (s *Service) OpenChunk(ctx context.Context, chunkID string, start, end *int64) (*http.Response, error) {
	chunkUUID, err := uuidValue(chunkID)
	if err != nil {
		return nil, errors.New("invalid chunk id")
	}
	var checksum string
	var size int64
	err = s.db.QueryRow(ctx, `SELECT checksum_sha256, size_bytes FROM chunks WHERE id = $1 AND state = 'available'`, chunkUUID).Scan(&checksum, &size)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("chunk metadata not found")
	}
	if err != nil {
		return nil, fmt.Errorf("load chunk metadata: %w", err)
	}
	rows, err := s.db.Query(ctx, `
		SELECT n.id::text, n.name, n.base_url
		FROM chunk_replicas cr JOIN storage_nodes n ON n.id = cr.node_id
		WHERE cr.chunk_id = $1 AND cr.state = 'available'
		  AND n.status = 'healthy' AND n.last_heartbeat > NOW() - INTERVAL '30 seconds'
		ORDER BY cr.verified_at DESC NULLS LAST, n.name
	`, chunkUUID)
	if err != nil {
		return nil, fmt.Errorf("find healthy chunk replicas: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var replica node
		if err := rows.Scan(&replica.id, &replica.name, &replica.url); err != nil {
			return nil, fmt.Errorf("read chunk replica: %w", err)
		}
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, replica.url+"/internal/v1/chunks/"+checksum, nil)
		if err != nil {
			continue
		}
		request.Header.Set("X-Internal-Token", s.token)
		if start != nil && end != nil {
			request.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", *start, *end))
		}
		response, err := s.client.Do(request)
		if err != nil {
			continue
		}
		wantStatus := http.StatusOK
		if start != nil && end != nil {
			wantStatus = http.StatusPartialContent
		}
		if response.StatusCode == wantStatus {
			if response.Header.Get("X-Checksum-Verified") == "true" || size == 0 {
				return response, nil
			}
		}
		response.Body.Close()
		nodeUUID, parseErr := uuidValue(replica.id)
		if parseErr == nil {
			_, _ = s.db.Exec(ctx, "UPDATE chunk_replicas SET state = 'failed' WHERE chunk_id = $1 AND node_id = $2", chunkUUID, nodeUUID)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read chunk replicas: %w", err)
	}
	return nil, errors.New("no healthy verified replica is available for this chunk")
}

func (s *Service) healthyReplicaCount(ctx context.Context, chunkID string) (int, error) {
	chunkUUID, err := uuidValue(chunkID)
	if err != nil {
		return 0, err
	}
	var count int
	err = s.db.QueryRow(ctx, `
		SELECT COUNT(*) FROM chunk_replicas cr JOIN storage_nodes n ON n.id = cr.node_id
		WHERE cr.chunk_id = $1 AND cr.state = 'available'
		  AND n.status = 'healthy' AND n.last_heartbeat > NOW() - INTERVAL '30 seconds'
	`, chunkUUID).Scan(&count)
	return count, err
}

func (s *Service) RepairOnce(ctx context.Context) error {
	rows, err := s.db.Query(ctx, `
		SELECT c.id::text, c.checksum_sha256, c.size_bytes
		FROM chunks c
		WHERE c.state = 'available'
		  AND (EXISTS (SELECT 1 FROM object_chunks oc WHERE oc.chunk_id = c.id)
		       OR EXISTS (SELECT 1 FROM upload_parts up WHERE up.chunk_id = c.id))
		  AND (SELECT COUNT(*) FROM chunk_replicas cr JOIN storage_nodes n ON n.id = cr.node_id
		       WHERE cr.chunk_id = c.id AND cr.state = 'available' AND n.status = 'healthy'
		         AND n.last_heartbeat > NOW() - INTERVAL '30 seconds') < $1
		ORDER BY c.created_at
		LIMIT 100
	`, s.factor)
	if err != nil {
		return fmt.Errorf("find chunks needing replicas: %w", err)
	}
	type repairItem struct {
		id, checksum string
		size         int64
	}
	items := make([]repairItem, 0)
	for rows.Next() {
		var item repairItem
		if err := rows.Scan(&item.id, &item.checksum, &item.size); err != nil {
			rows.Close()
			return fmt.Errorf("read chunk needing replicas: %w", err)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	for _, item := range items {
		if err := s.repairChunk(ctx, item.id, item.checksum, item.size); err != nil {
			logf("repair chunk %s: %v", item.id, err)
		}
	}
	return nil
}

func (s *Service) VerifyStaleReplicasOnce(ctx context.Context) error {
	rows, err := s.db.Query(ctx, `
		SELECT c.id::text, c.checksum_sha256, n.id::text, n.base_url
		FROM chunk_replicas cr
		JOIN chunks c ON c.id = cr.chunk_id
		JOIN storage_nodes n ON n.id = cr.node_id
		WHERE c.state = 'available' AND cr.state = 'available'
		  AND n.status = 'healthy' AND n.last_heartbeat > NOW() - INTERVAL '30 seconds'
		  AND (cr.verified_at IS NULL OR cr.verified_at < NOW() - INTERVAL '24 hours')
		ORDER BY cr.verified_at NULLS FIRST
		LIMIT 100
	`)
	if err != nil {
		return fmt.Errorf("find stale chunk replicas: %w", err)
	}
	type replica struct{ chunkID, checksum, nodeID, nodeURL string }
	items := make([]replica, 0)
	for rows.Next() {
		var item replica
		if err := rows.Scan(&item.chunkID, &item.checksum, &item.nodeID, &item.nodeURL); err != nil {
			rows.Close()
			return err
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	for _, item := range items {
		chunkUUID, err := uuidValue(item.chunkID)
		if err != nil {
			continue
		}
		nodeUUID, err := uuidValue(item.nodeID)
		if err != nil {
			continue
		}
		request, err := http.NewRequestWithContext(ctx, http.MethodPost, item.nodeURL+"/internal/v1/chunks/"+item.checksum+"/verify", nil)
		if err != nil {
			continue
		}
		request.Header.Set("X-Internal-Token", s.token)
		response, requestErr := s.client.Do(request)
		verified := false
		if requestErr == nil {
			_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
			verified = response.StatusCode == http.StatusNoContent
			response.Body.Close()
		}
		if verified {
			_, err = s.db.Exec(ctx, "UPDATE chunk_replicas SET verified_at = NOW() WHERE chunk_id = $1 AND node_id = $2 AND state = 'available'", chunkUUID, nodeUUID)
		} else {
			_, err = s.db.Exec(ctx, "UPDATE chunk_replicas SET state = 'failed' WHERE chunk_id = $1 AND node_id = $2 AND state = 'available'", chunkUUID, nodeUUID)
		}
		if err != nil {
			logf("record checksum verification for replica %s: %v", item.nodeID, err)
		}
	}
	return nil
}

func (s *Service) SweepGarbageOnce(ctx context.Context) error {
	rows, err := s.db.Query(ctx, `
		SELECT id::text FROM chunks c
		WHERE c.state = 'deleting'
		   OR (c.state = 'available' AND c.last_used_at < NOW() - INTERVAL '24 hours'
		       AND NOT EXISTS (SELECT 1 FROM object_chunks oc WHERE oc.chunk_id = c.id)
		       AND NOT EXISTS (SELECT 1 FROM upload_parts up WHERE up.chunk_id = c.id))
		ORDER BY c.created_at LIMIT 100
	`)
	if err != nil {
		return fmt.Errorf("find orphan chunks: %w", err)
	}
	ids := make([]string, 0)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	for _, id := range ids {
		if err := s.deleteOrphanChunk(ctx, id); err != nil {
			logf("clean orphan chunk %s: %v", id, err)
		}
	}
	return nil
}

func (s *Service) deleteOrphanChunk(ctx context.Context, id string) error {
	chunkUUID, err := uuidValue(id)
	if err != nil {
		return err
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var checksum, state string
	var ageEligible bool
	err = tx.QueryRow(ctx, `
		SELECT checksum_sha256, state, last_used_at < NOW() - INTERVAL '24 hours'
		FROM chunks WHERE id = $1 FOR UPDATE
	`, chunkUUID).Scan(&checksum, &state, &ageEligible)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if state == "available" && !ageEligible {
		return nil
	}
	var referenced bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM object_chunks WHERE chunk_id = $1)
		    OR EXISTS (SELECT 1 FROM upload_parts WHERE chunk_id = $1)
	`, chunkUUID).Scan(&referenced); err != nil {
		return err
	}
	if referenced {
		if state == "deleting" {
			_, err = tx.Exec(ctx, "UPDATE chunks SET state = 'available', last_used_at = NOW() WHERE id = $1", chunkUUID)
		}
		if err != nil {
			return err
		}
		return tx.Commit(ctx)
	}
	if state != "deleting" {
		if _, err := tx.Exec(ctx, "UPDATE chunks SET state = 'deleting' WHERE id = $1", chunkUUID); err != nil {
			return err
		}
	}
	rows, err := tx.Query(ctx, `SELECT n.base_url FROM chunk_replicas cr JOIN storage_nodes n ON n.id = cr.node_id WHERE cr.chunk_id = $1`, chunkUUID)
	if err != nil {
		return err
	}
	nodeURLs := make([]string, 0)
	for rows.Next() {
		var nodeURL string
		if err := rows.Scan(&nodeURL); err != nil {
			rows.Close()
			return err
		}
		nodeURLs = append(nodeURLs, nodeURL)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	for _, nodeURL := range nodeURLs {
		if err := s.deleteChunk(ctx, nodeURL, checksum); err != nil {
			return err
		}
	}
	_, err = s.db.Exec(ctx, `
		DELETE FROM chunks c WHERE c.id = $1 AND c.state = 'deleting'
		  AND NOT EXISTS (SELECT 1 FROM object_chunks oc WHERE oc.chunk_id = c.id)
		  AND NOT EXISTS (SELECT 1 FROM upload_parts up WHERE up.chunk_id = c.id)
	`, chunkUUID)
	return err
}

func (s *Service) deleteChunk(ctx context.Context, nodeURL, checksum string) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodDelete, nodeURL+"/internal/v1/chunks/"+checksum, nil)
	if err != nil {
		return err
	}
	request.Header.Set("X-Internal-Token", s.token)
	response, err := s.client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusNoContent && response.StatusCode != http.StatusNotFound {
		return fmt.Errorf("storage node returned HTTP %d deleting chunk", response.StatusCode)
	}
	return nil
}

func (s *Service) repairChunk(ctx context.Context, chunkID, checksum string, size int64) error {
	chunkUUID, err := uuidValue(chunkID)
	if err != nil {
		return err
	}
	count, err := s.healthyReplicaCount(ctx, chunkID)
	if err != nil || count >= s.factor {
		return err
	}
	targets, err := s.targets(ctx, chunkUUID, size)
	if err != nil {
		return err
	}
	sourceRows, err := s.db.Query(ctx, `
		SELECT n.base_url FROM chunk_replicas cr JOIN storage_nodes n ON n.id = cr.node_id
		WHERE cr.chunk_id = $1 AND cr.state = 'available' AND n.status = 'healthy'
		  AND n.last_heartbeat > NOW() - INTERVAL '30 seconds'
		ORDER BY cr.verified_at DESC NULLS LAST
	`, chunkUUID)
	if err != nil {
		return err
	}
	sources := make([]string, 0)
	for sourceRows.Next() {
		var sourceURL string
		if err := sourceRows.Scan(&sourceURL); err != nil {
			sourceRows.Close()
			return err
		}
		sources = append(sources, sourceURL)
	}
	if err := sourceRows.Err(); err != nil {
		sourceRows.Close()
		return err
	}
	sourceRows.Close()
	for _, target := range targets {
		copied := false
		for _, sourceURL := range sources {
			request, err := http.NewRequestWithContext(ctx, http.MethodGet, sourceURL+"/internal/v1/chunks/"+checksum, nil)
			if err != nil {
				continue
			}
			request.Header.Set("X-Internal-Token", s.token)
			response, err := s.client.Do(request)
			if err != nil {
				continue
			}
			if response.StatusCode != http.StatusOK || response.Header.Get("X-Checksum-Verified") != "true" {
				response.Body.Close()
				continue
			}
			err = s.putChunk(ctx, target, checksum, size, response.Body)
			response.Body.Close()
			if err == nil {
				copied = true
				break
			}
		}
		if !copied {
			continue
		}
		nodeUUID, err := uuidValue(target.id)
		if err != nil {
			return err
		}
		if _, err := s.db.Exec(ctx, `
			INSERT INTO chunk_replicas (chunk_id, node_id, state, verified_at)
			VALUES ($1, $2, 'available', NOW())
			ON CONFLICT (chunk_id, node_id) DO UPDATE SET state = 'available', verified_at = NOW()
		`, chunkUUID, nodeUUID); err != nil {
			return fmt.Errorf("record repaired replica: %w", err)
		}
		count++
		if count >= s.factor {
			return nil
		}
	}
	return fmt.Errorf("could not restore replication factor %d; currently %d healthy replicas", s.factor, count)
}

func (s *Service) Nodes(ctx context.Context) ([]NodeStatus, error) {
	rows, err := s.db.Query(ctx, `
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
		return nil, err
	}
	defer rows.Close()
	nodes := make([]NodeStatus, 0)
	for rows.Next() {
		var node NodeStatus
		if err := rows.Scan(&node.ID, &node.Name, &node.URL, &node.CapacityBytes, &node.UsedBytes, &node.Status, &node.LastHeartbeat, &node.ReplicaCount, &node.FailedReplicaCount, &node.VerificationDueCount); err != nil {
			return nil, err
		}
		nodes = append(nodes, node)
	}
	return nodes, rows.Err()
}

func logf(format string, values ...any) { fmt.Printf("storage: "+format+"\n", values...) }

func uuidValue(value string) (pgtype.UUID, error) {
	var id pgtype.UUID
	if err := id.Scan(value); err != nil || !id.Valid {
		if err == nil {
			err = errors.New("invalid UUID")
		}
		return pgtype.UUID{}, err
	}
	return id, nil
}
