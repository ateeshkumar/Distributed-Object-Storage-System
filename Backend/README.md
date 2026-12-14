# ObjectStore backend

The backend is a Go API plus a separate storage-node executable. PostgreSQL stores ownership, bucket/object/version metadata, upload sessions, chunk manifests, node heartbeats, and replica state. Storage nodes keep the chunk bytes on persistent local-disk volumes.

The stable integration route behavior, access models, pagination, versions, checksums, ranges, multipart lifecycle, limits, and error responses are documented in [the v1 API contract](../docs/API_CONTRACT.md). For frontend/backend examples and URL construction, see the [Developer Integration Guide](../docs/DEVELOPER_INTEGRATION_GUIDE.md). Handlers use typed DTOs for paginated object and multipart responses. Trusted backend app credentials are owner-managed, limited to one bucket and selected actions, and enforced on object and multipart routes.

## Run the complete local stack

Run from the repository root:

```powershell
docker compose up --build -d
docker compose ps
docker compose logs -f api
```

The source-build root Compose file starts PostgreSQL, the API, and three storage nodes. The API waits for PostgreSQL, applies embedded versioned migrations, and then reports healthy. Storage nodes register through authenticated heartbeats. The API is available at `http://localhost:28080` on the host and listens on port `8080` inside the Compose network. For the complete frontend and backend stack from published images without cloning source, see [Container Deployment](../docs/CONTAINER_DEPLOYMENT.md).

### Run with one storage node

For the single-node object-storage milestone, set `REPLICATION_FACTOR=1` in the root `.env` file, then start only PostgreSQL, the API, and one storage node:

```powershell
docker compose up --build -d postgres api storage-node-1
docker compose ps
```

In this mode, an object write is acknowledged after the single healthy node stores each checksummed chunk. This mode has no replica redundancy; use the default three-node stack when you need replicated writes.

For local development, copy `.env.example` to `.env` and change the values as needed. Defaults are development-only. `docker compose down` retains named data volumes; `docker compose down -v` deletes them.

The end-to-end Compose setup is the supported local run path. For Go development, start PostgreSQL with `docker compose up -d postgres`, set `DATABASE_URL`, `JWT_SECRET`, `INTERNAL_TOKEN`, and `TRANSFER_SIGNING_SECRET`, then run `go run ./cmd/api` here. Non-empty object writes need separately configured storage-node processes. Use Go 1.26.2 or newer.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | API listen port |
| `DATABASE_URL` | required | PostgreSQL connection URL |
| `JWT_SECRET` | required, at least 32 bytes | HS256 access-token signing key |
| `INTERNAL_TOKEN` | required, at least 32 bytes | Authenticates storage-node calls and heartbeats |
| `API_ALLOWED_ORIGINS` | empty | Comma-separated exact browser origins allowed to call the API from another site |
| `WEBAUTHN_RP_ID` | `localhost` | WebAuthn relying-party host/domain |
| `WEBAUTHN_ORIGIN` | `http://localhost:5173` | Exact browser origin allowed for passkey ceremonies |
| `MAX_OBJECT_BYTES` | `10737418240` | Maximum object size (10 GiB) |
| `MAX_PART_BYTES` | `67108864` | Maximum multipart part size (64 MiB) |
| `CHUNK_BYTES` | `8388608` | Direct-upload chunk size (8 MiB) |
| `REPLICATION_FACTOR` | `2` | Healthy node copies required before acknowledging a write |
| `APP_CREDENTIAL_MAX_ACTIVE_PER_BUCKET` | `10` | Maximum non-expired, non-revoked app credentials per bucket |
| `APP_CREDENTIAL_REQUESTS_PER_MINUTE` | `120` | Per-app-credential data API requests per minute |
| `TRANSFER_SIGNING_SECRET` | required, at least 32 bytes | HMAC key for short-lived signed transfer URLs |
| `SIGNED_TRANSFER_MAX_TTL_SECONDS` | `900` | Maximum URL lifetime; may be configured from 60 to 3600 seconds |
| `PUBLIC_API_BASE_URL` | `http://localhost:28080` | Public API origin/prefix used in returned transfer URLs |
| `STORAGE_TEMP_DIR` | OS temporary directory | Bounded per-chunk staging area for API uploads |

Storage nodes use `NODE_ID`, `NODE_NAME`, `NODE_URL`, `DATA_DIR`, `NODE_CAPACITY_BYTES`, `MAX_CHUNK_BYTES`, `API_HEARTBEAT_URL`, and `INTERNAL_TOKEN`. Heartbeats become stale after 30 seconds. The default Compose stack sets the node capacity to 100 GiB per node and retains bytes in separate named volumes.

When the frontend is hosted on a different domain, set `API_ALLOWED_ORIGINS` to the exact frontend origin (scheme and host, without a path), for example `https://ateeshkumar.github.io`. Also set `WEBAUTHN_ORIGIN` to that same origin and `WEBAUTHN_RP_ID` to its host (`ateeshkumar.github.io`) if passkey sign-in is enabled. Keep each bucket's own `allowed_origins` policy configured separately for public/protected reads and signed transfers.

## API routes

Authenticated user routes require `Authorization: Bearer <access_token>`.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/auth/register` | Create account and issue session token |
| `POST` | `/api/v1/auth/login` | Authenticate and issue session token |
| `POST` | `/api/v1/auth/passkeys/login/options` | Start account-independent passkey sign-in |
| `POST` | `/api/v1/auth/passkeys/login/{challengeID}` | Verify a passkey and issue a session token |
| `GET` | `/api/v1/auth/passkeys` | List the signed-in user's passkeys |
| `POST` | `/api/v1/auth/passkeys/register/options` | Begin enrolling a passkey |
| `POST` | `/api/v1/auth/passkeys/register/{challengeID}` | Complete passkey enrollment |
| `DELETE` | `/api/v1/auth/passkeys/{credentialID}` | Remove an owned passkey |
| `GET`, `POST`, `DELETE` | `/api/v1/buckets` and `/api/v1/buckets/{id}` | Owner-scoped bucket operations |
| `PUT` | `/api/v1/buckets/{id}/access` | Set bucket mode and allowed browser origins |
| `POST` | `/api/v1/buckets/{id}/access-tokens` | Issue a 30-day protected-mode read token |
| `DELETE` | `/api/v1/buckets/{id}/access-tokens` | Revoke all protected-mode read tokens |
| `GET`, `POST` | `/api/v1/buckets/{id}/app-credentials` | Owner-only app credential listing and creation; creation returns the secret once |
| `POST` | `/api/v1/buckets/{id}/app-credentials/{credentialID}/rotate` | Rotate a credential secret; old secret becomes invalid |
| `DELETE` | `/api/v1/buckets/{id}/app-credentials/{credentialID}` | Revoke a credential |
| `GET` | `/api/v1/buckets/{id}/app-credential-events` | Read credential lifecycle audit events |
| `POST` | `/api/v1/buckets/{bucketID}/objects?key={key}` | Stream an object and publish a new version |
| `GET` | `/api/v1/buckets/{bucketID}/objects` | List latest objects with prefix and offset pagination |
| `GET` | `/api/v1/buckets/{bucketID}/objects/versions?key={key}` | List available versions for an object key |
| `GET` | `/api/v1/objects/{id}` | Read an owned object version |
| `GET` | `/api/v1/objects/{id}/download` | Stream a verified object; supports one byte range |
| `POST` | `/api/v1/buckets/{bucketID}/transfer-urls/download` | Issue a short-lived, version-bound signed GET URL |
| `POST` | `/api/v1/buckets/{bucketID}/transfer-urls/upload` | Issue a short-lived, one-use signed PUT URL |
| `GET`, `PUT` | `/api/v1/transfers/{token}` | Transfer bytes using a signed URL; no user or app token is sent |
| `POST` | `/api/v1/objects/{id}/shares` | Create a public read link for the object's key |
| `DELETE` | `/api/v1/objects/{id}/shares` | Revoke all public links for the object's key |
| `DELETE` | `/api/v1/objects/{id}` | Delete an owned version; restore the previous latest version when applicable |
| `GET` | `/api/v1/access/buckets/{bucketID}/objects?key={key}&v=1` | Public/protected listing or versioned read; protected mode requires `X-Bucket-Token` |
| `POST` | `/api/v1/uploads` | Begin a 24-hour multipart upload |
| `PUT` | `/api/v1/uploads/{id}/parts/{partNumber}` | Upload or retry a part |
| `GET` | `/api/v1/uploads/{id}` | Read session state and uploaded part checksums |
| `POST` | `/api/v1/uploads/{id}/complete` | Verify ordered parts and atomically publish the object |
| `DELETE` | `/api/v1/uploads/{id}` | Abort an open multipart upload |
| `GET` | `/api/v1/nodes` | List heartbeat health, capacity, and recorded replica counts |
| `GET` | `/api/v1/monitoring/health` | View DB, node, and replica health summary |
| `GET` | `/api/v1/health`, `/api/v1/ready` | Liveness and PostgreSQL readiness |
| `GET` | `/metrics` | Prometheus text metrics |

Public share URLs use `GET /api/v1/shared/{token}?v={version}` and do not require authentication. Omit `v` to read the latest version; a positive `v` selects that available version. A share token grants read access to all available versions of its exact bucket/key until the owner revokes links for that key. Treat the URL like a credential and serve it only over HTTPS outside local development.

Trusted backend app credentials use `Authorization: Bearer <os_app_...>` on object and multipart data-plane routes. Each credential is bound to one bucket and explicit actions. The API stores only SHA-256 secret hashes, returns the secret only from create/rotate, supports expiry/revocation/rotation, records last use and lifecycle events, and defaults to 10 active credentials per bucket and 120 requests per minute per credential. Rate-limit counters are process-local; run one API process until the limiter is backed by shared state. Credential management itself always requires the owner's user session token.

Owners or authorized app credentials can request signed transfer URLs. Downloads bind the exact bucket, key, selected version, method, and expiry. Uploads bind the same scope plus any supplied size, content type, and SHA-256 constraints; PUT URLs are single-use, so request a fresh URL after a failed attempt. Set `PUBLIC_API_BASE_URL` to the externally reachable HTTPS API base behind a reverse proxy. The token is a short-lived bearer capability and is redacted from API request logs.

Buckets default to `private`. `public` enables anonymous listing and reads; `protected` requires a random, hashed-at-rest `X-Bucket-Token` that expires after 30 days. Both modes can use an exact-origin allowlist for browser requests. An empty allowlist allows any browser origin. CORS is not an authentication mechanism: public data can still be read by direct HTTP clients, and protected mode always requires its bucket token for listing and direct bucket reads. An explicitly created object share URL is a separate key-scoped bearer capability. Changing access mode revokes existing bucket tokens and object share links; saving `private` also clears any remaining links.

Direct object upload uses the request body for bytes and a URL-encoded `key` query value. Multipart part writes are replaceable by part number, so clients can retry a part after a lost response. Session status returns uploaded part sizes and checksums for resume decisions. Completion accepts an optional ordered `parts` list with each part number and expected SHA-256 checksum; the backend calculates the final object checksum from the stored part stream and makes completion idempotent. Uploads expire after 24 hours. The maintenance worker checks sessions every 15 seconds, removes expired or aborted session rows after 24 hours, and storage garbage collection later removes unreferenced part chunks.

Every successful direct or multipart upload to the same bucket and exact object key creates the next object version, including an upload with unchanged bytes. Listing returns the current version; `GET /api/v1/buckets/{bucketID}/objects/versions?key={key}` returns available versions newest first. Each version can be downloaded using its object ID.

Storage nodes register or refresh their records through an internal-token-authenticated heartbeat every 10 seconds. The API reports a node as offline after 30 seconds without a heartbeat and returns its configured capacity, reported disk usage, available and failed replica counts, and available replicas due for checksum verification. Chunk placement selects distinct healthy nodes that report enough free capacity, preferring nodes with more free space and using a stable per-chunk tie-break; background repair restores the configured replica count when capacity permits. The maintenance loop runs every 15 seconds and schedules checksum verification at least every 24 hours for active replicas.

## Storage and recovery behavior

- Each non-empty object is divided into content-addressed chunks. Nodes write to temporary files, verify SHA-256, sync, and atomically rename into their data directory.
- Writes succeed only after the configured number of distinct healthy nodes confirm each chunk. A failed write does not publish an available object.
- Node reads verify chunk checksums before serving full or ranged bytes. API downloads stream chunks to the client without buffering the whole object in memory.
- Background workers verify stored checksums daily, detect under-replicated referenced chunks, copy from a verified replica, and retry failed placements. They also expire old multipart sessions, remove abandoned pending uploads, and reclaim unreferenced chunk bytes after they are 24 hours old.
- PostgreSQL migrations are embedded in the API and checksummed. Do not edit an already-applied migration; add a new numbered SQL migration instead. Keep each migration file to one SQL statement.

The Compose stack is for local development and demos. Use TLS, strong external secrets, backups, capacity monitoring, and a separately managed migration/deployment process before exposing a production service.

See [docs/OPERATIONS.md](../docs/OPERATIONS.md) for deployment, health, metrics, backup, and upgrade procedures, and [docs/PERFORMANCE.md](../docs/PERFORMANCE.md) for range, upload, and throughput measurement guidance.
