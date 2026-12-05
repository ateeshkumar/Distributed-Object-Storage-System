package chunk

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"

	"github.com/go-chi/chi/v5"
)

var checksumPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)

type Config struct {
	ID            string
	Name          string
	URL           string
	DataDir       string
	InternalToken string
	CapacityBytes int64
	MaxChunkBytes int64
}

type Node struct {
	cfg      Config
	puts     atomic.Uint64
	gets     atomic.Uint64
	deletes  atomic.Uint64
	bytesIn  atomic.Uint64
	bytesOut atomic.Uint64
}

func New(cfg Config) (*Node, error) {
	if cfg.ID == "" || cfg.Name == "" || cfg.URL == "" || cfg.DataDir == "" || len(cfg.InternalToken) < 32 || cfg.CapacityBytes < 1 || cfg.MaxChunkBytes < 1 {
		return nil, errors.New("node configuration requires id, name, url, data dir, a 32-byte internal token, and positive storage limits")
	}
	if err := os.MkdirAll(cfg.DataDir, 0o750); err != nil {
		return nil, fmt.Errorf("create data directory: %w", err)
	}
	if err := cleanupTemporaryChunks(cfg.DataDir); err != nil {
		return nil, fmt.Errorf("clean interrupted chunk writes: %w", err)
	}
	return &Node{cfg: cfg}, nil
}

func (n *Node) Handler() http.Handler {
	router := chi.NewRouter()
	router.Get("/healthz", n.health)
	router.Get("/metrics", n.metrics)
	router.Group(func(internal chi.Router) {
		internal.Use(n.requireToken)
		internal.Get("/internal/v1/stats", n.stats)
		internal.Put("/internal/v1/chunks/{checksum}", n.putChunk)
		internal.Post("/internal/v1/chunks/{checksum}/verify", n.verifyChunk)
		internal.Get("/internal/v1/chunks/{checksum}", n.getChunk)
		internal.Head("/internal/v1/chunks/{checksum}", n.getChunk)
		internal.Delete("/internal/v1/chunks/{checksum}", n.deleteChunk)
	})
	return n.trackResponses(router)
}

func (n *Node) trackResponses(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(&responseCounter{ResponseWriter: w}, r)
	})
}

func (n *Node) requireToken(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got := []byte(r.Header.Get("X-Internal-Token"))
		want := []byte(n.cfg.InternalToken)
		if len(got) != len(want) || subtle.ConstantTimeCompare(got, want) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "internal authentication required"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (n *Node) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "node": n.cfg.Name})
}

func (n *Node) putChunk(w http.ResponseWriter, r *http.Request) {
	checksum := chi.URLParam(r, "checksum")
	if !checksumPattern.MatchString(checksum) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid chunk checksum"})
		return
	}
	destination := n.chunkPath(checksum)
	if err := os.MkdirAll(filepath.Dir(destination), 0o750); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not prepare chunk storage"})
		return
	}
	temporary, err := os.CreateTemp(filepath.Dir(destination), ".chunk-*.tmp")
	if err != nil {
		writeJSON(w, http.StatusInsufficientStorage, map[string]string{"error": "could not create temporary chunk"})
		return
	}
	temporaryPath := temporary.Name()
	defer os.Remove(temporaryPath)
	hasher := sha256.New()
	reader := http.MaxBytesReader(w, r.Body, n.cfg.MaxChunkBytes)
	size, err := io.Copy(io.MultiWriter(temporary, hasher), reader)
	if err != nil {
		_ = temporary.Close()
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "chunk exceeds node limit"})
		} else {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "could not read chunk body"})
		}
		return
	}
	if size == 0 || hex.EncodeToString(hasher.Sum(nil)) != checksum {
		_ = temporary.Close()
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": "chunk checksum mismatch or empty chunk"})
		return
	}
	if err := temporary.Sync(); err != nil {
		_ = temporary.Close()
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not sync chunk"})
		return
	}
	if err := temporary.Close(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not close chunk"})
		return
	}
	existingSize := int64(0)
	if existingInfo, statErr := os.Stat(destination); statErr == nil {
		existing, openErr := os.Open(destination)
		if openErr == nil {
			valid := verifyFile(existing, checksum)
			_ = existing.Close()
			if valid {
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		existingSize = existingInfo.Size()
	} else if !errors.Is(statErr, os.ErrNotExist) {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not inspect existing chunk"})
		return
	}
	used, err := directorySize(n.cfg.DataDir)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not inspect storage capacity"})
		return
	}
	if used-existingSize+size > n.cfg.CapacityBytes {
		writeJSON(w, http.StatusInsufficientStorage, map[string]string{"error": "storage node capacity exceeded"})
		return
	}
	if err := os.Rename(temporaryPath, destination); err != nil {
		if existing, openErr := os.Open(destination); openErr == nil {
			valid := verifyFile(existing, checksum)
			_ = existing.Close()
			if valid {
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not commit chunk"})
		return
	}
	n.puts.Add(1)
	n.bytesIn.Add(uint64(size))
	w.WriteHeader(http.StatusCreated)
}

func (n *Node) getChunk(w http.ResponseWriter, r *http.Request) {
	checksum := chi.URLParam(r, "checksum")
	if !checksumPattern.MatchString(checksum) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid chunk checksum"})
		return
	}
	file, err := os.Open(n.chunkPath(checksum))
	if errors.Is(err, os.ErrNotExist) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "chunk not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not open chunk"})
		return
	}
	defer file.Close()
	if !verifyFile(file, checksum) {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": "stored chunk failed checksum verification"})
		return
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not seek chunk"})
		return
	}
	stat, err := file.Stat()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not inspect chunk"})
		return
	}
	w.Header().Set("ETag", `"`+checksum+`"`)
	w.Header().Set("X-Checksum-Verified", "true")
	w.Header().Set("Content-Type", "application/octet-stream")
	if r.Method == http.MethodHead {
		w.Header().Set("Content-Length", fmt.Sprintf("%d", stat.Size()))
		return
	}
	before := w.(*responseCounter).bytes
	http.ServeContent(w, r, checksum, stat.ModTime(), file)
	if wrote := w.(*responseCounter).bytes - before; wrote > 0 {
		n.bytesOut.Add(wrote)
		n.gets.Add(1)
	}
}

func (n *Node) verifyChunk(w http.ResponseWriter, r *http.Request) {
	checksum := chi.URLParam(r, "checksum")
	if !checksumPattern.MatchString(checksum) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid chunk checksum"})
		return
	}
	file, err := os.Open(n.chunkPath(checksum))
	if errors.Is(err, os.ErrNotExist) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "chunk not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not open chunk"})
		return
	}
	defer file.Close()
	if !verifyFile(file, checksum) {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": "stored chunk failed checksum verification"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// responseCounter is installed by the metrics wrapper below.
type responseCounter struct {
	http.ResponseWriter
	bytes       uint64
	wroteHeader bool
}

func (w *responseCounter) WriteHeader(status int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true
	w.ResponseWriter.WriteHeader(status)
}

func (w *responseCounter) Write(data []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	n, err := w.ResponseWriter.Write(data)
	w.bytes += uint64(n)
	return n, err
}

func (n *Node) deleteChunk(w http.ResponseWriter, r *http.Request) {
	checksum := chi.URLParam(r, "checksum")
	if !checksumPattern.MatchString(checksum) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid chunk checksum"})
		return
	}
	if err := os.Remove(n.chunkPath(checksum)); err != nil && !errors.Is(err, os.ErrNotExist) {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not delete chunk"})
		return
	}
	n.deletes.Add(1)
	w.WriteHeader(http.StatusNoContent)
}

func (n *Node) stats(w http.ResponseWriter, _ *http.Request) {
	stats, err := n.StatsData()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not inspect storage directory"})
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

type Stats struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	URL           string `json:"url"`
	CapacityBytes int64  `json:"capacity_bytes"`
	UsedBytes     int64  `json:"used_bytes"`
}

func (n *Node) StatsData() (Stats, error) {
	used, err := directorySize(n.cfg.DataDir)
	if err != nil {
		return Stats{}, err
	}
	return Stats{ID: n.cfg.ID, Name: n.cfg.Name, URL: strings.TrimRight(n.cfg.URL, "/"), CapacityBytes: n.cfg.CapacityBytes, UsedBytes: used}, nil
}

func (n *Node) metrics(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	fmt.Fprintf(w, "objectstore_node_chunk_puts_total %d\n", n.puts.Load())
	fmt.Fprintf(w, "objectstore_node_chunk_gets_total %d\n", n.gets.Load())
	fmt.Fprintf(w, "objectstore_node_chunk_deletes_total %d\n", n.deletes.Load())
	fmt.Fprintf(w, "objectstore_node_bytes_written_total %d\n", n.bytesIn.Load())
	fmt.Fprintf(w, "objectstore_node_bytes_read_total %d\n", n.bytesOut.Load())
}

func (n *Node) chunkPath(checksum string) string {
	return filepath.Join(n.cfg.DataDir, checksum[:2], checksum[2:])
}

func verifyFile(file *os.File, expected string) bool {
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return false
	}
	hasher := sha256.New()
	if _, err := io.Copy(hasher, file); err != nil {
		return false
	}
	return hex.EncodeToString(hasher.Sum(nil)) == expected
}

func directorySize(root string) (int64, error) {
	var total int64
	err := filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() || strings.HasSuffix(entry.Name(), ".tmp") {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		total += info.Size()
		return nil
	})
	return total, err
}

func cleanupTemporaryChunks(root string) error {
	return filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !entry.IsDir() && strings.HasPrefix(entry.Name(), ".chunk-") && strings.HasSuffix(entry.Name(), ".tmp") {
			return os.Remove(path)
		}
		return nil
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
