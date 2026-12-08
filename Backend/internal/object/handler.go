package object

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"Backend/internal/auth"
	"Backend/internal/storage"
	"Backend/internal/transfer"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct {
	db            *pgxpool.Pool
	storage       *storage.Service
	tempDir       string
	maxObjectSize int64
	chunkSize     int64
}

type Object struct {
	ID          string    `json:"id"`
	Key         string    `json:"key"`
	Version     int64     `json:"version"`
	SizeBytes   int64     `json:"size_bytes"`
	ContentType string    `json:"content_type"`
	Checksum    string    `json:"checksum_sha256"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

// ObjectListResponse and ObjectVersionListResponse are the stable paginated
// response shapes used by owner and bucket-access list endpoints.
type ObjectListResponse struct {
	Objects []Object `json:"objects"`
	Limit   int      `json:"limit"`
	Offset  int      `json:"offset"`
	HasMore bool     `json:"has_more"`
}

type ObjectVersionListResponse struct {
	Versions []Object `json:"versions"`
	Limit    int      `json:"limit"`
	Offset   int      `json:"offset"`
	HasMore  bool     `json:"has_more"`
}

type manifestChunk struct {
	ID         string
	SizeBytes  int64
	OffsetByte int64
}

var errQuotaExceeded = errors.New("bucket quota exceeded")

func RegisterRoutes(router chi.Router, db *pgxpool.Pool, storageService *storage.Service, tempDir string, maxObjectSize, chunkSize int64) *Handler {
	handler := &Handler{db: db, storage: storageService, tempDir: tempDir, maxObjectSize: maxObjectSize, chunkSize: chunkSize}
	router.Post("/api/v1/buckets/{bucketID}/objects", handler.upload)
	router.Get("/api/v1/buckets/{bucketID}/objects", handler.list)
	router.Get("/api/v1/buckets/{bucketID}/objects/versions", handler.versions)
	router.Get("/api/v1/objects/{id}", handler.metadata)
	router.Get("/api/v1/objects/{id}/download", handler.download)
	router.Post("/api/v1/objects/{id}/shares", handler.createShare)
	router.Delete("/api/v1/objects/{id}/shares", handler.revokeShares)
	router.Delete("/api/v1/objects/{id}", handler.delete)
	return handler
}

func RegisterPublicRoutes(router chi.Router, db *pgxpool.Pool, storageService *storage.Service) {
	handler := &Handler{db: db, storage: storageService}
	router.Get("/api/v1/shared/{token}", handler.sharedDownload)
	router.Options("/api/v1/shared/{token}", handler.sharedOptions)
	router.Get("/api/v1/access/buckets/{bucketID}/objects", handler.bucketAccessObjects)
	router.Options("/api/v1/access/buckets/{bucketID}/objects", handler.bucketAccessOptions)
}

func (h *Handler) upload(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseUUID(chi.URLParam(r, "bucketID"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	key := r.URL.Query().Get("key")
	if key == "" || len([]byte(key)) > 1024 || strings.ContainsRune(key, '\x00') {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "key is required and must be at most 1024 bytes"})
		return
	}
	h.uploadObject(w, r, userID, bucketID, key, nil)
}

// UploadSigned handles a previously authorized one-time upload capability.
func (h *Handler) UploadSigned(w http.ResponseWriter, r *http.Request, claims transfer.Claims) {
	userID, userOK := parseUUID(claims.UserID)
	bucketID, bucketOK := parseUUID(claims.BucketID)
	if !userOK || !bucketOK {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid signed upload scope"})
		return
	}
	h.uploadObject(w, r, userID, bucketID, claims.Key, &claims)
}

func (h *Handler) uploadObject(w http.ResponseWriter, r *http.Request, userID, bucketID pgtype.UUID, key string, constraints *transfer.Claims) {
	contentType := normalizedContentType(r.Header.Get("Content-Type"))
	if constraints != nil && constraints.ContentType != "" && contentType != constraints.ContentType {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Content-Type does not match the signed transfer"})
		return
	}
	objectID, version, err := h.beginObject(r.Context(), bucketID, userID, key, contentType)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	if err != nil {
		log.Printf("begin object upload: %v", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not start object upload"})
		return
	}
	completed := false
	defer func() {
		if !completed {
			h.discardPending(objectID)
		}
	}()
	if err := os.MkdirAll(h.tempDir, 0o750); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not prepare temporary storage"})
		return
	}
	tempDir, err := os.MkdirTemp(h.tempDir, "object-upload-*")
	if err != nil {
		writeJSON(w, http.StatusInsufficientStorage, map[string]string{"error": "could not create temporary storage"})
		return
	}
	defer os.RemoveAll(tempDir)
	reader := http.MaxBytesReader(w, r.Body, h.maxObjectSize)
	objectHash := sha256.New()
	var total int64
	sequence := 0
	for {
		path := filepath.Join(tempDir, fmt.Sprintf("chunk-%08d", sequence))
		file, err := os.Create(path)
		if err != nil {
			writeJSON(w, http.StatusInsufficientStorage, map[string]string{"error": "could not stage object chunk"})
			return
		}
		chunkHash := sha256.New()
		written, copyErr := io.CopyN(io.MultiWriter(file, chunkHash, objectHash), reader, h.chunkSize)
		if syncErr := file.Sync(); syncErr != nil && copyErr == nil {
			copyErr = syncErr
		}
		if closeErr := file.Close(); closeErr != nil && copyErr == nil {
			copyErr = closeErr
		}
		if copyErr != nil && !errors.Is(copyErr, io.EOF) && !errors.Is(copyErr, io.ErrUnexpectedEOF) {
			var tooLarge *http.MaxBytesError
			if errors.As(copyErr, &tooLarge) {
				writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "object exceeds configured upload limit"})
			} else {
				log.Printf("read object body: %v", copyErr)
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "could not read object body"})
			}
			return
		}
		if written == 0 {
			_ = os.Remove(path)
			break
		}
		checksum := hex.EncodeToString(chunkHash.Sum(nil))
		chunkID, err := h.storage.StoreFile(r.Context(), checksum, written, path)
		if err != nil {
			log.Printf("store object chunk: %v", err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage is temporarily below its required durability level"})
			return
		}
		objectUUID, _ := parseUUID(objectID)
		chunkUUID, _ := parseUUID(chunkID)
		if _, err := h.db.Exec(r.Context(), `
			INSERT INTO object_chunks (object_id, chunk_id, sequence_number, offset_bytes)
			VALUES ($1, $2, $3, $4)
		`, objectUUID, chunkUUID, sequence, total); err != nil {
			log.Printf("record object chunk: %v", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not record object chunk"})
			return
		}
		if _, err := h.db.Exec(r.Context(), "UPDATE objects SET updated_at = NOW() WHERE id = $1 AND status = 'pending'", objectUUID); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not update upload progress"})
			return
		}
		total += written
		sequence++
		if errors.Is(copyErr, io.EOF) || errors.Is(copyErr, io.ErrUnexpectedEOF) {
			break
		}
	}
	checksum := hex.EncodeToString(objectHash.Sum(nil))
	if constraints != nil && constraints.SizeBytes != nil && total != *constraints.SizeBytes {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "uploaded body size does not match the signed transfer"})
		return
	}
	if constraints != nil && constraints.ChecksumSHA256 != "" && checksum != constraints.ChecksumSHA256 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "uploaded body checksum does not match the signed transfer"})
		return
	}
	object, err := h.finalizeObject(r.Context(), objectID, bucketID, userID, key, version, total, checksum)
	if errors.Is(err, errQuotaExceeded) {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "object would exceed the bucket quota"})
		return
	}
	if err != nil {
		log.Printf("finalize object upload: %v", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not finalize object"})
		return
	}
	completed = true
	writeJSON(w, http.StatusCreated, object)
}

// DownloadSigned streams exactly the object version bound into a signed URL.
func (h *Handler) DownloadSigned(w http.ResponseWriter, r *http.Request, claims transfer.Claims) {
	userID, userOK := parseUUID(claims.UserID)
	bucketID, bucketOK := parseUUID(claims.BucketID)
	if !userOK || !bucketOK || claims.Version == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid signed download scope"})
		return
	}
	var item Object
	err := h.db.QueryRow(r.Context(), `
		SELECT o.id::text, o.object_key, o.version_number, o.size_bytes, o.content_type, COALESCE(o.checksum_sha256, ''), o.created_at, o.updated_at
		FROM objects o JOIN buckets b ON b.id=o.bucket_id
		WHERE o.bucket_id=$1 AND b.user_id=$2 AND o.object_key=$3 AND o.version_number=$4 AND o.status='available'
	`, bucketID, userID, claims.Key, *claims.Version).Scan(&item.ID, &item.Key, &item.Version, &item.SizeBytes, &item.ContentType, &item.Checksum, &item.CreatedAt, &item.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "object version not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not load signed object"})
		return
	}
	if claims.SizeBytes != nil && item.SizeBytes != *claims.SizeBytes || claims.ContentType != "" && item.ContentType != claims.ContentType || claims.ChecksumSHA256 != "" && item.Checksum != claims.ChecksumSHA256 {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "object metadata no longer matches the signed transfer"})
		return
	}
	h.streamObject(w, r, item, item.ID)
}

func (h *Handler) beginObject(ctx context.Context, bucketID, userID pgtype.UUID, key, contentType string) (string, int64, error) {
	tx, err := h.db.Begin(ctx)
	if err != nil {
		return "", 0, err
	}
	defer tx.Rollback(ctx)
	var ownedID string
	if err := tx.QueryRow(ctx, "SELECT id::text FROM buckets WHERE id = $1 AND user_id = $2 FOR UPDATE", bucketID, userID).Scan(&ownedID); err != nil {
		return "", 0, err
	}
	var version int64
	if err := tx.QueryRow(ctx, "SELECT COALESCE(MAX(version_number), 0) + 1 FROM objects WHERE bucket_id = $1 AND object_key = $2", bucketID, key).Scan(&version); err != nil {
		return "", 0, err
	}
	var objectID string
	err = tx.QueryRow(ctx, `
		INSERT INTO objects (bucket_id, object_key, size_bytes, content_type, status, version_number, is_latest)
		VALUES ($1, $2, 0, $3, 'pending', $4, FALSE)
		RETURNING id::text
	`, bucketID, key, contentType, version).Scan(&objectID)
	if err != nil {
		return "", 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return "", 0, err
	}
	return objectID, version, nil
}

func (h *Handler) finalizeObject(ctx context.Context, objectID string, bucketID, userID pgtype.UUID, key string, version, size int64, checksum string) (Object, error) {
	tx, err := h.db.Begin(ctx)
	if err != nil {
		return Object{}, err
	}
	defer tx.Rollback(ctx)
	objectUUID, ok := parseUUID(objectID)
	if !ok {
		return Object{}, errors.New("invalid object id")
	}
	var quota pgtype.Int8
	if err := tx.QueryRow(ctx, "SELECT quota_bytes FROM buckets WHERE id = $1 AND user_id = $2 FOR UPDATE", bucketID, userID).Scan(&quota); err != nil {
		return Object{}, err
	}
	var used, priorSize, currentVersion int64
	if err := tx.QueryRow(ctx, `SELECT COALESCE(SUM(size_bytes), 0) FROM objects WHERE bucket_id = $1 AND is_latest AND status = 'available'`, bucketID).Scan(&used); err != nil {
		return Object{}, err
	}
	if err := tx.QueryRow(ctx, `SELECT COALESCE(MAX(size_bytes), 0) FROM objects WHERE bucket_id = $1 AND object_key = $2 AND is_latest AND status = 'available'`, bucketID, key).Scan(&priorSize); err != nil {
		return Object{}, err
	}
	if err := tx.QueryRow(ctx, `SELECT COALESCE(MAX(version_number), 0) FROM objects WHERE bucket_id = $1 AND object_key = $2 AND is_latest AND status = 'available'`, bucketID, key).Scan(&currentVersion); err != nil {
		return Object{}, err
	}
	becomesLatest := version > currentVersion
	if becomesLatest && quota.Valid && used-priorSize+size > quota.Int64 {
		return Object{}, errQuotaExceeded
	}
	if becomesLatest {
		if _, err := tx.Exec(ctx, "UPDATE objects SET is_latest = FALSE WHERE bucket_id = $1 AND object_key = $2 AND is_latest", bucketID, key); err != nil {
			return Object{}, err
		}
	}
	var object Object
	err = tx.QueryRow(ctx, `
		UPDATE objects SET size_bytes = $2, checksum_sha256 = $3, status = 'available', is_latest = $4, updated_at = NOW()
		WHERE id = $1 AND status = 'pending'
		RETURNING id::text, object_key, version_number, size_bytes, content_type, checksum_sha256, created_at, updated_at
	`, objectUUID, size, checksum, becomesLatest).Scan(&object.ID, &object.Key, &object.Version, &object.SizeBytes, &object.ContentType, &object.Checksum, &object.CreatedAt, &object.UpdatedAt)
	if err != nil {
		return Object{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Object{}, err
	}
	return object, nil
}

func (h *Handler) discardPending(objectID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	objectUUID, ok := parseUUID(objectID)
	if !ok {
		return
	}
	_, _ = h.db.Exec(ctx, "DELETE FROM objects WHERE id = $1 AND status = 'pending'", objectUUID)
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseUUID(chi.URLParam(r, "bucketID"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid bucket id"})
		return
	}
	var owned bool
	if err := h.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM buckets WHERE id = $1 AND user_id = $2)", bucketID, userID).Scan(&owned); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list objects"})
		return
	}
	if !owned {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	limit := parseBoundedInt(r.URL.Query().Get("limit"), 50, 1, 100)
	offset := parseBoundedInt(r.URL.Query().Get("offset"), 0, 0, 1_000_000)
	prefix := r.URL.Query().Get("prefix")
	rows, err := h.db.Query(r.Context(), `
		SELECT id::text, object_key, version_number, size_bytes, content_type, checksum_sha256, created_at, updated_at
		FROM objects WHERE bucket_id = $1 AND is_latest AND status = 'available' AND LEFT(object_key, length($2)) = $2
		ORDER BY object_key, id LIMIT $3 OFFSET $4
	`, bucketID, prefix, limit+1, offset)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list objects"})
		return
	}
	defer rows.Close()
	objects := make([]Object, 0, limit)
	for rows.Next() {
		var item Object
		if err := scanObject(rows, &item); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list objects"})
			return
		}
		objects = append(objects, item)
	}
	if err := rows.Err(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list objects"})
		return
	}
	hasMore := len(objects) > limit
	if hasMore {
		objects = objects[:limit]
	}
	writeJSON(w, http.StatusOK, ObjectListResponse{Objects: objects, Limit: limit, Offset: offset, HasMore: hasMore})
}

func (h *Handler) versions(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	bucketID, ok := parseUUID(chi.URLParam(r, "bucketID"))
	key := r.URL.Query().Get("key")
	if !ok || key == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "valid bucket id and key are required"})
		return
	}
	var owned bool
	if err := h.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM buckets WHERE id = $1 AND user_id = $2)", bucketID, userID).Scan(&owned); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list object versions"})
		return
	}
	if !owned {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	limit := parseBoundedInt(r.URL.Query().Get("limit"), 50, 1, 100)
	offset := parseBoundedInt(r.URL.Query().Get("offset"), 0, 0, 1_000_000)
	rows, err := h.db.Query(r.Context(), `
		SELECT id::text, object_key, version_number, size_bytes, content_type, checksum_sha256, created_at, updated_at
		FROM objects WHERE bucket_id = $1 AND object_key = $2 AND status = 'available'
		ORDER BY version_number DESC LIMIT $3 OFFSET $4
	`, bucketID, key, limit+1, offset)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list object versions"})
		return
	}
	defer rows.Close()
	versions := make([]Object, 0, limit)
	for rows.Next() {
		var item Object
		if err := scanObject(rows, &item); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list object versions"})
			return
		}
		versions = append(versions, item)
	}
	if err := rows.Err(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not list object versions"})
		return
	}
	hasMore := len(versions) > limit
	if hasMore {
		versions = versions[:limit]
	}
	writeJSON(w, http.StatusOK, ObjectVersionListResponse{Versions: versions, Limit: limit, Offset: offset, HasMore: hasMore})
}

func (h *Handler) metadata(w http.ResponseWriter, r *http.Request) {
	object, _, err := h.loadObject(r.Context(), r, chi.URLParam(r, "id"))
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "object not found"})
		return
	}
	if err != nil {
		status := http.StatusInternalServerError
		if err.Error() == "invalid object id" {
			status = http.StatusBadRequest
		}
		writeJSON(w, status, map[string]string{"error": "could not read object metadata"})
		return
	}
	writeJSON(w, http.StatusOK, object)
}

func (h *Handler) download(w http.ResponseWriter, r *http.Request) {
	object, objectID, err := h.loadObject(r.Context(), r, chi.URLParam(r, "id"))
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "object not found"})
		return
	}
	if err != nil {
		status := http.StatusInternalServerError
		if err.Error() == "invalid object id" {
			status = http.StatusBadRequest
		}
		writeJSON(w, status, map[string]string{"error": "could not load object"})
		return
	}
	h.streamObject(w, r, object, objectID)
}

func (h *Handler) streamObject(w http.ResponseWriter, r *http.Request, object Object, objectID string) {
	start, end, partial, rangeErr := parseRange(r.Header.Get("Range"), object.SizeBytes)
	if rangeErr != nil {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", object.SizeBytes))
		writeJSON(w, http.StatusRequestedRangeNotSatisfiable, map[string]string{"error": "requested byte range is not satisfiable"})
		return
	}
	chunks, err := h.loadManifest(r.Context(), objectID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not load object manifest"})
		return
	}
	type streamChunk struct {
		manifestChunk
		start, end int64
	}
	streamChunks := make([]streamChunk, 0, len(chunks))
	var manifestSize int64
	for _, item := range chunks {
		if item.OffsetByte != manifestSize || item.SizeBytes <= 0 {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "object manifest is inconsistent"})
			return
		}
		manifestSize += item.SizeBytes
		chunkEnd := item.OffsetByte + item.SizeBytes - 1
		if chunkEnd < start || item.OffsetByte > end {
			continue
		}
		streamChunks = append(streamChunks, streamChunk{
			manifestChunk: item,
			start:         max(start, item.OffsetByte) - item.OffsetByte,
			end:           min(end, chunkEnd) - item.OffsetByte,
		})
	}
	if manifestSize != object.SizeBytes {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "object manifest size does not match metadata"})
		return
	}
	length := int64(0)
	if object.SizeBytes > 0 {
		length = end - start + 1
	}
	var firstResponse *http.Response
	if length > 0 {
		if len(streamChunks) == 0 {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "object manifest contains no downloadable chunks"})
			return
		}
		first := streamChunks[0]
		firstResponse, err = h.storage.OpenChunk(r.Context(), first.ID, &first.start, &first.end)
		if err != nil {
			log.Printf("open first object chunk %s: %v", first.ID, err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "object storage is temporarily unavailable"})
			return
		}
	}
	w.Header().Set("Content-Type", object.ContentType)
	w.Header().Set("Content-Length", strconv.FormatInt(length, 10))
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("ETag", `"`+object.Checksum+`"`)
	w.Header().Set("X-Object-Id", object.ID)
	w.Header().Set("X-Checksum-SHA256", object.Checksum)
	if partial {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, object.SizeBytes))
		w.WriteHeader(http.StatusPartialContent)
	} else {
		w.WriteHeader(http.StatusOK)
	}
	if length == 0 {
		return
	}
	for index, item := range streamChunks {
		response := firstResponse
		if index > 0 {
			response, err = h.storage.OpenChunk(r.Context(), item.ID, &item.start, &item.end)
			if err != nil {
				log.Printf("read object chunk %s: %v", item.ID, err)
				return
			}
		}
		chunkLength := item.end - item.start + 1
		copied, copyErr := io.CopyN(w, response.Body, chunkLength)
		_ = response.Body.Close()
		if copyErr != nil || copied != chunkLength {
			log.Printf("stream object chunk %s: copied %d bytes: %v", item.ID, copied, copyErr)
			return
		}
	}
}

func (h *Handler) delete(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	objectID, ok := parseUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid object id"})
		return
	}
	tx, err := h.db.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not delete object"})
		return
	}
	defer tx.Rollback(r.Context())
	var bucketID pgtype.UUID
	var key string
	var isLatest bool
	err = tx.QueryRow(r.Context(), `
		SELECT o.bucket_id, o.object_key, o.is_latest
		FROM objects o JOIN buckets b ON b.id = o.bucket_id
		WHERE o.id = $1 AND b.user_id = $2 AND o.status = 'available'
		FOR UPDATE OF b, o
	`, objectID, userID).Scan(&bucketID, &key, &isLatest)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "object not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not delete object"})
		return
	}
	if _, err := tx.Exec(r.Context(), "DELETE FROM objects WHERE id = $1", objectID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not delete object"})
		return
	}
	if isLatest {
		_, err = tx.Exec(r.Context(), `
			UPDATE objects SET is_latest = TRUE, updated_at = NOW()
			WHERE id = (
				SELECT id FROM objects WHERE bucket_id = $1 AND object_key = $2 AND status = 'available'
				ORDER BY version_number DESC LIMIT 1
			)
		`, bucketID, key)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not restore prior object version"})
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not delete object"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) loadObject(ctx context.Context, r *http.Request, idText string) (Object, string, error) {
	userID, ok := userUUID(ctx)
	if !ok {
		return Object{}, "", errors.New("authentication required")
	}
	objectID, ok := parseUUID(idText)
	if !ok {
		return Object{}, "", errors.New("invalid object id")
	}
	var object Object
	err := h.db.QueryRow(ctx, `
		SELECT o.id::text, o.object_key, o.version_number, o.size_bytes, o.content_type, COALESCE(o.checksum_sha256, ''), o.created_at, o.updated_at
		FROM objects o JOIN buckets b ON b.id = o.bucket_id
		WHERE o.id = $1 AND b.user_id = $2 AND o.status = 'available'
	`, objectID, userID).Scan(&object.ID, &object.Key, &object.Version, &object.SizeBytes, &object.ContentType, &object.Checksum, &object.CreatedAt, &object.UpdatedAt)
	return object, object.ID, err
}

func (h *Handler) loadManifest(ctx context.Context, objectID string) ([]manifestChunk, error) {
	objectUUID, ok := parseUUID(objectID)
	if !ok {
		return nil, errors.New("invalid object id")
	}
	rows, err := h.db.Query(ctx, `
		SELECT c.id::text, c.size_bytes, oc.offset_bytes
		FROM object_chunks oc JOIN chunks c ON c.id = oc.chunk_id
		WHERE oc.object_id = $1 ORDER BY oc.sequence_number
	`, objectUUID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]manifestChunk, 0)
	for rows.Next() {
		var item manifestChunk
		if err := rows.Scan(&item.ID, &item.SizeBytes, &item.OffsetByte); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (h *Handler) objectUsage(ctx context.Context, bucketID pgtype.UUID) (int64, error) {
	var size int64
	err := h.db.QueryRow(ctx, "SELECT COALESCE(SUM(size_bytes), 0) FROM objects WHERE bucket_id = $1 AND is_latest AND status = 'available'", bucketID).Scan(&size)
	return size, err
}

func normalizedContentType(value string) string {
	if value == "" {
		return "application/octet-stream"
	}
	mediaType, _, err := mime.ParseMediaType(value)
	if err != nil || mediaType == "" {
		return "application/octet-stream"
	}
	return mediaType
}

func parseBoundedInt(value string, fallback, minimum, maximum int) int {
	if value == "" {
		return fallback
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed < minimum || parsed > maximum {
		return fallback
	}
	return parsed
}

func parseRange(value string, size int64) (int64, int64, bool, error) {
	if value == "" {
		if size == 0 {
			return 0, -1, false, nil
		}
		return 0, size - 1, false, nil
	}
	if size <= 0 || !strings.HasPrefix(value, "bytes=") || strings.Contains(value, ",") {
		return 0, 0, false, errors.New("invalid range")
	}
	parts := strings.SplitN(strings.TrimPrefix(value, "bytes="), "-", 2)
	if len(parts) != 2 {
		return 0, 0, false, errors.New("invalid range")
	}
	if parts[0] == "" {
		suffix, err := strconv.ParseInt(parts[1], 10, 64)
		if err != nil || suffix <= 0 {
			return 0, 0, false, errors.New("invalid suffix range")
		}
		if suffix > size {
			suffix = size
		}
		return size - suffix, size - 1, true, nil
	}
	start, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || start < 0 || start >= size {
		return 0, 0, false, errors.New("invalid range start")
	}
	end := size - 1
	if parts[1] != "" {
		end, err = strconv.ParseInt(parts[1], 10, 64)
		if err != nil || end < start {
			return 0, 0, false, errors.New("invalid range end")
		}
		if end >= size {
			end = size - 1
		}
	}
	return start, end, true, nil
}

func scanObject(row interface{ Scan(...any) error }, object *Object) error {
	return row.Scan(&object.ID, &object.Key, &object.Version, &object.SizeBytes, &object.ContentType, &object.Checksum, &object.CreatedAt, &object.UpdatedAt)
}

func userUUID(ctx context.Context) (pgtype.UUID, bool) {
	text, ok := auth.UserIDFromContext(ctx)
	if !ok {
		return pgtype.UUID{}, false
	}
	return parseUUID(text)
}

func parseUUID(value string) (pgtype.UUID, bool) {
	var id pgtype.UUID
	if err := id.Scan(value); err != nil || !id.Valid {
		return pgtype.UUID{}, false
	}
	return id, true
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
