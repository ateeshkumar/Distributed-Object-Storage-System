package upload

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"Backend/internal/auth"
	"Backend/internal/object"
	"Backend/internal/storage"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct {
	db        *pgxpool.Pool
	storage   *storage.Service
	tempDir   string
	maxPart   int64
	maxObject int64
}

type initiateRequest struct {
	BucketID    string `json:"bucket_id"`
	Key         string `json:"key"`
	ContentType string `json:"content_type"`
}

type expectedPart struct {
	PartNumber int    `json:"part_number"`
	Checksum   string `json:"checksum_sha256"`
}

type MultipartState string

const (
	MultipartOpen       MultipartState = "open"
	MultipartCompleting MultipartState = "completing"
	MultipartCompleted  MultipartState = "completed"
	MultipartExpired    MultipartState = "expired"
)

type multipartInitiateResponse struct {
	UploadID     string         `json:"upload_id"`
	BucketID     string         `json:"bucket_id"`
	Key          string         `json:"key"`
	Status       MultipartState `json:"status"`
	ExpiresAt    time.Time      `json:"expires_at"`
	MaxPartBytes int64          `json:"max_part_bytes"`
}

type uploadedPartResponse struct {
	PartNumber int    `json:"part_number"`
	SizeBytes  int64  `json:"size_bytes"`
	Checksum   string `json:"checksum_sha256"`
}

type multipartStatusResponse struct {
	UploadID          string                 `json:"upload_id"`
	BucketID          string                 `json:"bucket_id"`
	Key               string                 `json:"key"`
	Status            MultipartState         `json:"status"`
	ExpiresAt         time.Time              `json:"expires_at"`
	CompletedObjectID *string                `json:"completed_object_id"`
	Parts             []uploadedPartResponse `json:"parts"`
}

type part struct {
	Number   int
	ChunkID  string
	Size     int64
	Checksum string
}

var errQuotaExceeded = errors.New("bucket quota exceeded")

func RegisterRoutes(router chi.Router, db *pgxpool.Pool, storageService *storage.Service, tempDir string, maxPartBytes, maxObjectBytes int64) {
	h := &Handler{db: db, storage: storageService, tempDir: tempDir, maxPart: maxPartBytes, maxObject: maxObjectBytes}
	router.Post("/api/v1/uploads", h.initiate)
	router.Get("/api/v1/uploads/{id}", h.status)
	router.Put("/api/v1/uploads/{id}/parts/{partNumber}", h.putPart)
	router.Post("/api/v1/uploads/{id}/complete", h.complete)
	router.Delete("/api/v1/uploads/{id}", h.abort)
}

func (h *Handler) initiate(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	var request initiateRequest
	if err := decodeJSON(w, r, &request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON request"})
		return
	}
	bucketID, ok := parseUUID(request.BucketID)
	if !ok || request.Key == "" || len([]byte(request.Key)) > 1024 || strings.ContainsRune(request.Key, '\x00') {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "valid bucket_id and object key are required"})
		return
	}
	if !auth.AppCredentialAllowsBucket(r.Context(), request.BucketID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "app credential is scoped to a different bucket"})
		return
	}
	contentType := strings.TrimSpace(request.ContentType)
	if contentType == "" {
		contentType = "application/octet-stream"
	} else if mediaType, _, err := mime.ParseMediaType(contentType); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid content_type"})
		return
	} else {
		contentType = mediaType
	}
	var uploadID string
	var expiresAt time.Time
	err := h.db.QueryRow(r.Context(), `
		INSERT INTO multipart_uploads (user_id, bucket_id, object_key, content_type)
		SELECT $1, b.id, $3, $4 FROM buckets b WHERE b.id = $2 AND b.user_id = $1
		RETURNING id::text, expires_at
	`, userID, bucketID, request.Key, contentType).Scan(&uploadID, &expiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "bucket not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not start multipart upload"})
		return
	}
	writeJSON(w, http.StatusCreated, multipartInitiateResponse{
		UploadID: uploadID, BucketID: request.BucketID, Key: request.Key,
		Status: MultipartOpen, ExpiresAt: expiresAt, MaxPartBytes: h.maxPart,
	})
}

func (h *Handler) putPart(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	uploadID, ok := parseUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid upload id"})
		return
	}
	partNumber, err := strconv.Atoi(chi.URLParam(r, "partNumber"))
	if err != nil || partNumber < 1 || partNumber > 10000 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "part number must be between 1 and 10000"})
		return
	}
	if ok, expired, err := h.uploadOpen(r.Context(), uploadID, userID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read upload state"})
		return
	} else if expired {
		writeJSON(w, http.StatusGone, map[string]string{"error": "multipart upload has expired"})
		return
	} else if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "open upload not found"})
		return
	}
	if err := os.MkdirAll(h.tempDir, 0o750); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not prepare temporary storage"})
		return
	}
	file, err := os.CreateTemp(h.tempDir, "upload-part-*")
	if err != nil {
		writeJSON(w, http.StatusInsufficientStorage, map[string]string{"error": "could not stage upload part"})
		return
	}
	path := file.Name()
	defer os.Remove(path)
	hasher := sha256.New()
	size, copyErr := io.Copy(io.MultiWriter(file, hasher), http.MaxBytesReader(w, r.Body, h.maxPart))
	if syncErr := file.Sync(); syncErr != nil && copyErr == nil {
		copyErr = syncErr
	}
	if closeErr := file.Close(); closeErr != nil && copyErr == nil {
		copyErr = closeErr
	}
	if copyErr != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(copyErr, &tooLarge) {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "upload part exceeds configured size limit"})
		} else {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "could not read upload part"})
		}
		return
	}
	if size == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "upload parts cannot be empty"})
		return
	}
	checksum := hex.EncodeToString(hasher.Sum(nil))
	chunkID, err := h.storage.StoreFile(r.Context(), checksum, size, path)
	if err != nil {
		log.Printf("store multipart upload part: %v", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage is temporarily below its required durability level"})
		return
	}
	chunkUUID, ok := parseUUID(chunkID)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "storage returned invalid chunk metadata"})
		return
	}
	command, err := h.db.Exec(r.Context(), `
		INSERT INTO upload_parts (upload_id, part_number, chunk_id, size_bytes, checksum_sha256)
		SELECT u.id, $3, $4, $5, $6 FROM multipart_uploads u
		WHERE u.id = $1 AND u.user_id = $2 AND u.status = 'open' AND u.expires_at > NOW()
		ON CONFLICT (upload_id, part_number) DO UPDATE SET
			chunk_id = EXCLUDED.chunk_id, size_bytes = EXCLUDED.size_bytes,
			checksum_sha256 = EXCLUDED.checksum_sha256, updated_at = NOW()
	`, uploadID, userID, partNumber, chunkUUID, size, checksum)
	if err != nil || command.RowsAffected() == 0 {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "upload is no longer open"})
		return
	}
	w.Header().Set("ETag", `"`+checksum+`"`)
	writeJSON(w, http.StatusCreated, uploadedPartResponse{PartNumber: partNumber, SizeBytes: size, Checksum: checksum})
}

func (h *Handler) status(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	uploadID, ok := parseUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid upload id"})
		return
	}
	var status, key string
	var bucketID string
	var expires time.Time
	var objectID *string
	err := h.db.QueryRow(r.Context(), `
		SELECT status, object_key, bucket_id::text, expires_at, completed_object_id::text
		FROM multipart_uploads WHERE id = $1 AND user_id = $2
	`, uploadID, userID).Scan(&status, &key, &bucketID, &expires, &objectID)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "upload not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read upload state"})
		return
	}
	rows, err := h.db.Query(r.Context(), `SELECT part_number, size_bytes, checksum_sha256 FROM upload_parts WHERE upload_id = $1 ORDER BY part_number`, uploadID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read upload parts"})
		return
	}
	parts := make([]uploadedPartResponse, 0)
	for rows.Next() {
		var number int
		var size int64
		var checksum string
		if err := rows.Scan(&number, &size, &checksum); err != nil {
			rows.Close()
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read upload parts"})
			return
		}
		parts = append(parts, uploadedPartResponse{PartNumber: number, SizeBytes: size, Checksum: checksum})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read upload parts"})
		return
	}
	rows.Close()
	writeJSON(w, http.StatusOK, multipartStatusResponse{
		UploadID: uploadID.String(), BucketID: bucketID, Key: key, Status: MultipartState(status),
		ExpiresAt: expires, CompletedObjectID: objectID, Parts: parts,
	})
}

func (h *Handler) complete(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	uploadID, ok := parseUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid upload id"})
		return
	}
	var request struct {
		Parts []expectedPart `json:"parts"`
	}
	if r.ContentLength != 0 {
		if err := decodeJSON(w, r, &request); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid completion request"})
			return
		}
	}
	var status string
	var bucketID pgtype.UUID
	var key, contentType string
	var completedObjectID *string
	err := h.db.QueryRow(r.Context(), `
		SELECT status, bucket_id, object_key, content_type, completed_object_id::text
		FROM multipart_uploads WHERE id = $1 AND user_id = $2
	`, uploadID, userID).Scan(&status, &bucketID, &key, &contentType, &completedObjectID)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "upload not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read upload state"})
		return
	}
	if status == "completed" {
		if completedObjectID == nil {
			writeJSON(w, http.StatusGone, map[string]string{"error": "completed object was removed"})
			return
		}
		objectID, _ := parseUUID(*completedObjectID)
		item, err := loadObjectForUser(r.Context(), h.db, objectID, userID)
		if err != nil {
			writeJSON(w, http.StatusGone, map[string]string{"error": "completed object is unavailable"})
			return
		}
		writeJSON(w, http.StatusOK, item)
		return
	}
	if status == "completing" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "upload completion is already in progress"})
		return
	}
	if status != "open" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "upload is not open"})
		return
	}
	var expires time.Time
	if err := h.db.QueryRow(r.Context(), "SELECT expires_at FROM multipart_uploads WHERE id = $1", uploadID).Scan(&expires); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read upload expiration"})
		return
	}
	if time.Now().After(expires) {
		writeJSON(w, http.StatusGone, map[string]string{"error": "multipart upload has expired"})
		return
	}
	command, err := h.db.Exec(r.Context(), `
		UPDATE multipart_uploads SET status = 'completing', updated_at = NOW()
		WHERE id = $1 AND user_id = $2 AND status = 'open' AND expires_at > NOW()
	`, uploadID, userID)
	if err != nil || command.RowsAffected() != 1 {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "upload is no longer open"})
		return
	}
	finished := false
	defer func() {
		if !finished {
			resetCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_, _ = h.db.Exec(resetCtx, `UPDATE multipart_uploads SET status = 'open', updated_at = NOW() WHERE id = $1 AND status = 'completing'`, uploadID)
		}
	}()
	parts, err := h.loadParts(r.Context(), uploadID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read upload parts"})
		return
	}
	if len(parts) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "at least one part is required"})
		return
	}
	if len(request.Parts) > 0 {
		if len(request.Parts) != len(parts) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "completion part list does not match uploaded parts"})
			return
		}
		for i, expected := range request.Parts {
			if expected.PartNumber != parts[i].Number || !strings.EqualFold(expected.Checksum, parts[i].Checksum) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "completion checksum or part number mismatch"})
				return
			}
		}
	}
	var total int64
	objectHash := sha256.New()
	for index, item := range parts {
		if item.Number != index+1 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "parts must be consecutive starting at 1"})
			return
		}
		if total+item.Size > h.maxObject {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "object exceeds configured upload limit"})
			return
		}
		start, end := int64(0), item.Size-1
		response, err := h.storage.OpenChunk(r.Context(), item.ChunkID, &start, &end)
		if err != nil {
			log.Printf("verify upload part %d: %v", item.Number, err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "uploaded part is not currently readable"})
			return
		}
		copied, copyErr := io.CopyN(objectHash, response.Body, item.Size)
		_ = response.Body.Close()
		if copyErr != nil || copied != item.Size {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "uploaded part could not be verified"})
			return
		}
		total += item.Size
		if _, err := h.db.Exec(r.Context(), "UPDATE multipart_uploads SET updated_at = NOW() WHERE id = $1 AND status = 'completing'", uploadID); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not update completion progress"})
			return
		}
	}
	checksum := hex.EncodeToString(objectHash.Sum(nil))
	item, err := h.createCompletedObject(r.Context(), uploadID, bucketID, userID, key, contentType, parts, total, checksum)
	if errors.Is(err, errQuotaExceeded) {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "object would exceed the bucket quota"})
		return
	}
	if err != nil {
		log.Printf("complete multipart upload: %v", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not complete multipart upload"})
		return
	}
	finished = true
	writeJSON(w, http.StatusOK, item)
}

func (h *Handler) createCompletedObject(ctx context.Context, uploadID, bucketID, userID pgtype.UUID, key, contentType string, parts []part, size int64, checksum string) (object.Object, error) {
	tx, err := h.db.Begin(ctx)
	if err != nil {
		return object.Object{}, err
	}
	defer tx.Rollback(ctx)
	var uploadStatus string
	if err := tx.QueryRow(ctx, "SELECT status FROM multipart_uploads WHERE id = $1 AND user_id = $2 FOR UPDATE", uploadID, userID).Scan(&uploadStatus); err != nil || uploadStatus != "completing" {
		return object.Object{}, errors.New("upload is not completing")
	}
	var quota pgtype.Int8
	if err := tx.QueryRow(ctx, "SELECT quota_bytes FROM buckets WHERE id = $1 AND user_id = $2 FOR UPDATE", bucketID, userID).Scan(&quota); err != nil {
		return object.Object{}, err
	}
	var used, priorSize, currentVersion int64
	if err := tx.QueryRow(ctx, `SELECT COALESCE(SUM(size_bytes), 0) FROM objects WHERE bucket_id = $1 AND is_latest AND status = 'available'`, bucketID).Scan(&used); err != nil {
		return object.Object{}, err
	}
	if err := tx.QueryRow(ctx, `SELECT COALESCE(MAX(size_bytes), 0) FROM objects WHERE bucket_id = $1 AND object_key = $2 AND is_latest AND status = 'available'`, bucketID, key).Scan(&priorSize); err != nil {
		return object.Object{}, err
	}
	var version int64
	if err := tx.QueryRow(ctx, "SELECT COALESCE(MAX(version_number), 0) + 1 FROM objects WHERE bucket_id = $1 AND object_key = $2", bucketID, key).Scan(&version); err != nil {
		return object.Object{}, err
	}
	if err := tx.QueryRow(ctx, `SELECT COALESCE(MAX(version_number), 0) FROM objects WHERE bucket_id = $1 AND object_key = $2 AND is_latest AND status = 'available'`, bucketID, key).Scan(&currentVersion); err != nil {
		return object.Object{}, err
	}
	becomesLatest := version > currentVersion
	if becomesLatest && quota.Valid && used-priorSize+size > quota.Int64 {
		return object.Object{}, errQuotaExceeded
	}
	var objectID string
	if err := tx.QueryRow(ctx, `
		INSERT INTO objects (bucket_id, object_key, size_bytes, content_type, status, version_number, is_latest)
		VALUES ($1, $2, $3, $4, 'pending', $5, FALSE) RETURNING id::text
	`, bucketID, key, size, contentType, version).Scan(&objectID); err != nil {
		return object.Object{}, err
	}
	objectUUID, ok := parseUUID(objectID)
	if !ok {
		return object.Object{}, errors.New("database returned invalid object id")
	}
	var offset int64
	for sequence, item := range parts {
		chunkUUID, ok := parseUUID(item.ChunkID)
		if !ok {
			return object.Object{}, errors.New("invalid part chunk id")
		}
		if _, err := tx.Exec(ctx, `INSERT INTO object_chunks (object_id, chunk_id, sequence_number, offset_bytes) VALUES ($1, $2, $3, $4)`, objectUUID, chunkUUID, sequence, offset); err != nil {
			return object.Object{}, err
		}
		offset += item.Size
	}
	if becomesLatest {
		if _, err := tx.Exec(ctx, "UPDATE objects SET is_latest = FALSE WHERE bucket_id = $1 AND object_key = $2 AND is_latest", bucketID, key); err != nil {
			return object.Object{}, err
		}
	}
	var result object.Object
	if err := tx.QueryRow(ctx, `
		UPDATE objects SET checksum_sha256 = $2, status = 'available', is_latest = $3, updated_at = NOW()
		WHERE id = $1 RETURNING id::text, object_key, version_number, size_bytes, content_type, checksum_sha256, created_at, updated_at
	`, objectUUID, checksum, becomesLatest).Scan(&result.ID, &result.Key, &result.Version, &result.SizeBytes, &result.ContentType, &result.Checksum, &result.CreatedAt, &result.UpdatedAt); err != nil {
		return object.Object{}, err
	}
	if _, err := tx.Exec(ctx, `UPDATE multipart_uploads SET status = 'completed', completed_object_id = $2, updated_at = NOW() WHERE id = $1`, uploadID, objectUUID); err != nil {
		return object.Object{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return object.Object{}, err
	}
	return result, nil
}

func (h *Handler) loadParts(ctx context.Context, uploadID pgtype.UUID) ([]part, error) {
	rows, err := h.db.Query(ctx, `
		SELECT up.part_number, up.chunk_id::text, up.size_bytes, up.checksum_sha256
		FROM upload_parts up WHERE up.upload_id = $1 ORDER BY up.part_number
	`, uploadID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	parts := make([]part, 0)
	for rows.Next() {
		var item part
		if err := rows.Scan(&item.Number, &item.ChunkID, &item.Size, &item.Checksum); err != nil {
			return nil, err
		}
		parts = append(parts, item)
	}
	return parts, rows.Err()
}

func (h *Handler) uploadOpen(ctx context.Context, uploadID, userID pgtype.UUID) (open, expired bool, err error) {
	var status string
	err = h.db.QueryRow(ctx, "SELECT status, expires_at <= NOW() FROM multipart_uploads WHERE id = $1 AND user_id = $2", uploadID, userID).Scan(&status, &expired)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, false, nil
	}
	return status == "open" && !expired, expired, err
}

func (h *Handler) abort(w http.ResponseWriter, r *http.Request) {
	userID, ok := userUUID(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}
	uploadID, ok := parseUUID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid upload id"})
		return
	}
	command, err := h.db.Exec(r.Context(), `
		DELETE FROM multipart_uploads WHERE id = $1 AND user_id = $2 AND status IN ('open', 'expired')
	`, uploadID, userID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not abort upload"})
		return
	}
	if command.RowsAffected() == 0 {
		var status string
		err := h.db.QueryRow(r.Context(), "SELECT status FROM multipart_uploads WHERE id = $1 AND user_id = $2", uploadID, userID).Scan(&status)
		if errors.Is(err, pgx.ErrNoRows) {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not abort upload"})
			return
		}
		writeJSON(w, http.StatusConflict, map[string]string{"error": "completed or completing uploads cannot be aborted"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func loadObjectForUser(ctx context.Context, db *pgxpool.Pool, id, userID pgtype.UUID) (object.Object, error) {
	var result object.Object
	err := db.QueryRow(ctx, `
		SELECT o.id::text, o.object_key, o.version_number, o.size_bytes, o.content_type, o.checksum_sha256, o.created_at, o.updated_at
		FROM objects o JOIN buckets b ON b.id = o.bucket_id
		WHERE o.id = $1 AND b.user_id = $2 AND o.status = 'available'
	`, id, userID).Scan(&result.ID, &result.Key, &result.Version, &result.SizeBytes, &result.ContentType, &result.Checksum, &result.CreatedAt, &result.UpdatedAt)
	return result, err
}

func decodeJSON(w http.ResponseWriter, r *http.Request, destination any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		if err == nil {
			return errors.New("request body must contain one JSON value")
		}
		return err
	}
	return nil
}

func userUUID(ctx context.Context) (pgtype.UUID, bool) {
	text, ok := auth.UserIDFromContext(ctx)
	if !ok {
		return pgtype.UUID{}, false
	}
	return parseUUID(text)
}

func parseUUID(text string) (pgtype.UUID, bool) {
	var id pgtype.UUID
	if err := id.Scan(text); err != nil || !id.Valid {
		return pgtype.UUID{}, false
	}
	return id, true
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
