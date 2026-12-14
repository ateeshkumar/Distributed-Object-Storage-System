# ObjectStore Chat History and Handoff

Captured: 2026-12-05 (Asia/Kolkata)

This file is a portable handoff for another AI model or contributor. It records the requests, decisions, project state, and open issue from the conversation so far. The original roadmap remains in `Distributed_Object_Storage_Project_Roadmap.docx`; the S3-aligned revision is `Distributed_Object_Storage_Project_Roadmap_S3_Aligned.docx`. Append future decisions here when the project context changes.

## Conversation history

1. **User asked:** “read thi file” and referenced `Distributed_Object_Storage_Project_Roadmap.docx`.
   - The document was read. It is a 10-week blueprint for an S3-inspired object-storage project using React + TypeScript + Vite, Go + Chi, PostgreSQL, optional Redis, local-disk storage nodes, replication, repair, and monitoring.
   - The user explicitly said to distinguish instructions inside the attachment from the request. The roadmap is reference material; its checklist is not by itself authorization to implement every item.

2. **User asked:** “goude me in backend”.
   - The backend was initially a small Go entry point and `go.mod`.
   - Guidance was given to add a Chi router and `GET /api/v1/health`, then run the API locally. The current API source now contains that health endpoint.

3. **User asked:** “create one readme file in parrent folder”.
   - Created the root `README.md` with project description, current implementation status, backend/frontend run instructions, current health endpoint, and planned milestones.
   - After moving the API entry point, the backend command in the README was updated to `go run ./cmd/api`.

4. **User asked:** “one git ingnore at root level”.
   - Created a root `.gitignore` for environment files, Node/Vite artifacts, Go binaries and test artifacts, editor files, and OS files. `Frontend/.gitignore` also exists separately.

5. **User asked why `git push -u origin main` failed.**
   - Git commands in the workspace first reported “detected dubious ownership” because the folder is owned by the Windows account `Ateesh`, while the sandbox commands run as `CodexSandboxOffline`.
   - Read-only checks were then run with a command-scoped `safe.directory` exception; no global Git config was changed.
   - The branch was `main`; the last observed remote was `https://github.com/ateeshkumar/Distributed-Object-Storage-System.git`.

6. **User provided this push error:**
   ```text
   fatal: the receiving end does not support this repository's hash algorithm
   fatal: the remote end hung up unexpectedly
   error: failed to push some refs to 'https://github.com/ateeshkumar/Distributed-Object-Storage-System.git'
   ```
   - `git rev-parse --show-object-format` in this workspace returned `sha1`.
   - The error indicates the local and remote Git repositories use incompatible object hash formats. GitHub documents that different formats cannot exchange commits and a repository’s format cannot be changed after creation.
   - Suggested remedy: create a new empty GitHub repository using SHA-1 (the default), then set the local `origin` URL to that repository and push. The issue was still unresolved at the last check: `origin` still showed the URL above. Check the actual remote URL and its hash format before retrying.
   - This Git object format issue is separate from SHA-256 checksums used by the storage application for object data.

7. **User asked:** “create full folder structure in backend”.
   - Created the roadmap’s backend directories and `.gitkeep` markers for empty directories.
   - Moved the API entry point from `Backend/main.go` to `Backend/cmd/api/main.go` and updated the root README run command.

8. **User asked:** “create one file where you have to store all chat histry so that we can use by any model”.
   - This file is the requested portable project history and handoff.

9. **User asked:** “devide the backend task into multiple parts”.
   - Added an eight-phase backend plan to this file, from API/database foundations through storage, replication, and operations.

10. **User asked to start Phase 2, Database foundation.**
    - Added PostgreSQL Compose setup, a `pgxpool`, embedded SQL migrations for users/buckets/objects, and a database readiness endpoint. Updated the root README with local run instructions.

11. **User asked for Phase 3, Users and buckets.**
    - Added registration/login, bcrypt password hashing, one-hour HS256 bearer tokens, protected owner-scoped bucket list/create/delete routes, and bucket name validation. Updated the README and this handoff. No tests or database-backed request flow have been run.

12. **User asked:** “now complete these work in frontend and use tailwind css”.
    - Replaced the Vite starter screen with a Tailwind storage console for registration/login and authenticated bucket management. Added Vite API proxying and updated frontend/root documentation. The production build passed; no test suite or live API flow was run.

13. **User asked:** “maintain folder structure in frotned also”.
    - Reorganized the frontend into the roadmap's app, components, features, pages, hooks, services, store, types, and utils structure. Active authentication and bucket screens moved into their respective feature/page folders; unused roadmap folders have `.gitkeep` markers.

14. **User asked:** “maintain the history and readme”.
   - Refreshed the root README with the current project layout and links to the frontend guide and this handoff.
   - Updated `Frontend/README.md` to describe the actual assets, reserved folders, and which screens/features are still planned.
   - Keep this history and the README files aligned with future implementation changes.

15. **User asked:** “now construct the backend fully and make on compose file which i can run directly from docker”.
   - Implemented the object, multipart, node, replication, integrity, repair, quota, range-download, garbage-collection, and metrics paths described below.
   - Added a root `docker-compose.yml` that builds the API and storage-node executable and runs PostgreSQL plus three storage nodes with named persistent volumes.
   - Added a multi-target Go `Backend/Dockerfile`, root `.env.example`, and backend setup/API reference. The root and backend READMEs use `docker compose up --build -d`.
   - The local Go build, `docker compose config`, and `docker compose build` for all services succeeded. The services were not started, so migrations and database-backed request flows still need a runtime check.

## Current repository state

```text
.
├── Backend/
│   ├── cmd/{api/main.go,storage-node/main.go}
│   ├── internal/
│   │   ├── auth/{handler.go,http.go,token.go}
│   │   ├── bucket/handler.go
│   │   ├── chunk/node.go
│   │   ├── config/config.go
│   │   ├── metadata/postgres.go
│   │   ├── monitoring/metrics.go
│   │   ├── object/{handler.go,worker.go}
│   │   ├── storage/{nodes_http.go,service.go}
│   │   └── upload/{handler.go,worker.go}
│   ├── migrations/{000001..000019, migrate.go}
│   ├── Dockerfile
│   ├── .dockerignore
│   ├── README.md
│   ├── go.mod
│   └── go.sum
├── docker-compose.yml
├── .env.example
├── .gitignore
├── CHAT_HISTORY.md
├── README.md
├── Frontend/
│   └── src/ (see `Frontend/README.md` for the full frontend map)
└── Distributed_Object_Storage_Project_Roadmap.docx
```

### Implemented backend behavior

- Go module is `Backend`; the Chi API listens on port `8080` and the separate storage-node executable listens on `9090`.
- The API includes request IDs/logging/recovery, liveness/readiness, graceful shutdown, PostgreSQL pooling, embedded checksummed migrations, bcrypt registration/login, and one-hour HS256 bearer tokens.
- Bucket/object/upload routes are owner-scoped. Object versions support streamed upload/download, range reads, SHA-256 checksums, listing, quotas, and delete/restore behavior.
- Multipart uploads support session creation, bounded part writes, retry by part replacement, status/resume, checksum verification, completion, abort, and expiry cleanup.
- Storage nodes persist content-addressed chunks on disk and report health/capacity via authenticated heartbeats. Placement requires the configured number of distinct healthy replicas. Workers repair under-replicated data, verify stale replicas, and reclaim old unreferenced chunks.
- Root `docker-compose.yml` runs PostgreSQL, the API, and three storage nodes. `/metrics` exposes Prometheus-format API counters.

## Guidance from the roadmap

Keep binary data on storage nodes and control-plane metadata in PostgreSQL. Stream large data rather than buffering whole objects. The roadmap is a project guide, not a substitute for the user's current request.

## Open item for the next session

Resolve the Git push hash-format mismatch. First inspect the current values:

```powershell
git remote -v
git rev-parse --show-object-format
```

If the local repository is SHA-1 and the remote is SHA-256, use a new matching SHA-1 GitHub repository and update `origin` to its URL before pushing `main`. Do not assume the previous remote changed; the last observed `origin` still pointed at `Distributed-Object-Storage-System.git`.

## Backend task breakdown

Build the backend in these phases. Finish the deliverable for a phase before starting the next one.

1. **API foundation** — Chi server, versioned routes, health endpoint, environment configuration, middleware, and graceful shutdown are implemented.
2. **Database foundation** — PostgreSQL local setup, `pgxpool`, embedded versioned SQL migrations, migration checksums, and a database readiness endpoint are implemented. The first migrations create users, buckets, and objects metadata.
3. **Users, authorization, and buckets** — Registration/login with bcrypt password hashes and one-hour HS256 bearer tokens, protected bucket list/create/delete endpoints, owner scoping, and bucket-name validation are implemented.
4. **Object storage** — Direct streaming and multipart APIs, versions, quota accounting, SHA-256 chunks, HTTP range downloads, and disk-backed storage are implemented.
5. **Multipart uploads** — Sessions, bounded parts, retry/resume, idempotent completion, abort, and expiration cleanup are implemented.
6. **Storage-node control plane** — Separate storage-node executable, authenticated registration/heartbeats, health/capacity reporting, and node placement are implemented.
7. **Replication, integrity, and repair** — Replica state, durability checks, periodic checksum verification, and repair are implemented.
8. **Operational readiness** — Health endpoints, Prometheus metrics, Docker Compose deployment, and docs are implemented. API keys, bucket policies, Grafana dashboards, load/failure testing, and benchmark results remain.

Core storage and replication are implemented. Remaining work is API keys/policies, frontend object/multipart workflows, dashboards, and operational/performance validation.

## Database foundation implementation (2026-12-05)

The user asked to start Phase 2. Added:

- `Backend/deployments/docker/docker-compose.yml` for a local PostgreSQL 17 service, loopback-only host port, persistent named volume, and health check.
- `Backend/internal/metadata/postgres.go` to parse `DATABASE_URL`, configure a `pgxpool` (maximum 10 connections), and verify connectivity.
- `Backend/migrations/migrate.go` to apply embedded `.sql` migrations in filename order under a PostgreSQL advisory lock, recording checksums in `schema_migrations` and rejecting edits to already-applied migrations.
- `Backend/migrations/000001_create_users.sql`, `000002_create_buckets.sql`, and `000003_create_objects.sql`.
- API startup now requires `DATABASE_URL`, opens the pool, applies migrations, and provides `GET /api/v1/ready` (`503` if PostgreSQL is unavailable). `GET /api/v1/health` remains a process liveness check.
- `Backend/go.mod` and `go.sum` now include `github.com/jackc/pgx/v5` v5.13.0. `go mod tidy` completed.
- Root `README.md` includes commands to start PostgreSQL and run the API, plus a note that automatic startup migrations are for development.

No database container or API process was started, and no tests were run. The setup still needs a local smoke check. Migration SQL files must each contain one SQL statement. Compose credentials are for local development only.


## Users and buckets implementation (2026-12-05)

The user asked to implement Phase 3. Added:

- `Backend/internal/auth/token.go` for HS256 JWT issuance/validation, a one-hour expiry, a required 32-byte `JWT_SECRET`, bearer middleware, and authenticated user context.
- `Backend/internal/auth/handler.go` and `http.go` for registration/login JSON endpoints, normalized email, bcrypt password hashes, duplicate-account handling, and bounded/strict JSON decoding.
- `Backend/internal/bucket/handler.go` for authenticated bucket list/create/delete. SQL is scoped by the verified JWT subject; deletion is restricted to owned empty buckets. Quota bytes are optional and cannot be negative.
- `Backend/migrations/000004_validate_bucket_names.sql` adds the DB bucket-name constraint without changing an earlier migration.
- `Backend/cmd/api/main.go` wires public auth endpoints and protected bucket endpoints. `Backend/go.mod` now includes jwt v5 and `golang.org/x/crypto` for bcrypt; `go mod tidy` completed.
- Root `README.md` documents registration/login, bearer tokens, bucket APIs, and local environment variables.

No database container was started and no tests were run. A local request flow still needs to be checked. Registration rejects passwords below 8 or over 72 bytes. JWTs expire after one hour; there is no refresh/revocation endpoint yet.

## Frontend implementation (2026-12-05)

The user asked to complete the current frontend work and use Tailwind CSS. Added:

- Tailwind CSS v4 and `@tailwindcss/vite`; configured the plugin and `@import "tailwindcss"`.
- A responsive ObjectStore sign-in/create-account screen in `Frontend/src/features/auth/AuthScreen.tsx` and bucket workspace in `Frontend/src/pages/Buckets/BucketsPage.tsx`, with session routing in `Frontend/src/app/App.tsx`.
- Registration/login API calls, session-scoped bearer token storage, readiness status, bucket search/list/create/delete, quota display, loading/empty/error states, and confirmation before deletion.
- `Frontend/src/services/api.ts` and `Frontend/src/types/api.ts` for typed calls and API models.
- Shared `components/ui`, `components/layout`, and `components/storage` folders; utility helpers in `Frontend/src/utils/format.ts`.
- A Vite `/api` proxy to `http://localhost:8080`, avoiding CORS setup during local development.
- Roadmap folders for hooks, store, future pages, and future object/multipart/replication features, with `.gitkeep` markers where implementation is pending.
- Frontend and root README documentation.

`npm.cmd run build` passed (TypeScript and Vite production bundle). No frontend test suite or database-backed API flow was run. The frontend uses `sessionStorage`; tokens are forgotten on sign-out/tab close, but the backend currently has no token revocation or refresh endpoint.

## Docker PostgreSQL host-port conflict (2026-12-05)

The user reported Docker failing to bind host port `127.0.0.1:5432` with a Windows socket permissions error while starting the full Compose stack. Changed the PostgreSQL host mapping to `127.0.0.1:${POSTGRES_PORT:-5433}:5432` and added `POSTGRES_PORT=5433` to `.env.example`. The container port stays `5432`, so the API's Compose-network `DATABASE_URL` remains `postgres:5432`. Updated the root README's host-run API URL and Compose guidance to use the new default and explain the override. If 5433 is also unavailable, set another free host port in `.env`.
## Passkey and device biometric sign-in (2026-12-05)

The user asked to add face unlock as another login option. Implemented this with WebAuthn/passkeys so face or fingerprint data stays on the device; the backend stores public credential records only. The device may use Face ID, Windows Hello, fingerprint, or its screen lock for local verification.

- Added `github.com/go-webauthn/webauthn` v0.18.2 and configured the relying party with `WEBAUTHN_RP_ID` and `WEBAUTHN_ORIGIN`; Compose and `.env.example` default to `localhost` and `http://localhost:5173`.
- Added migrations for credential storage and expiring, one-time registration/login ceremonies. Passkey sign-in uses discoverable credentials and does not require the user to enter an email. Credential ownership, user handle, challenge, origin, RP ID, signature, and user verification are checked through the WebAuthn library.
- Added public passkey login options/verification routes plus authenticated routes to list, register, and remove credentials. Successful authentication stores updated authenticator counters.
- Added a passkey sign-in option on the auth screen and a **Passkeys** management dialog in the workspace. Updated frontend/backend/root READMEs.
- `go build ./...` passed with Go 1.26.2; `npm.cmd run build` passed; `docker compose config --quiet` passed (Docker emitted a warning that its user config file was inaccessible, but configuration validation returned success). No tests or live database/browser ceremony were run.

To use locally, start the backend and PostgreSQL, run the frontend at `http://localhost:5173`, sign in with the password, then use **Passkeys** to enroll this device. The frontend requires HTTPS except on localhost. For deployment, set the relying-party ID to the frontend host and the exact allowed origin to the HTTPS frontend origin.
- Removed the root .gitignore rule for CHAT_HISTORY.md so the requested project history can be versioned with the README.

## S3-aligned roadmap update (2026-12-05)

The user asked to revise the project roadmap to follow AWS S3 features. Created `Distributed_Object_Storage_Project_Roadmap_S3_Aligned.docx` because the original DOCX was open and could not be replaced. The existing source remains unchanged.

- The revised roadmap sets a scoped S3-compatible API goal and explicitly avoids claiming full AWS service parity or AWS durability/availability guarantees.
- It records the current Go/PostgreSQL, authentication/passkey, bucket/object, multipart, replicated storage, Compose, and React baseline, and distinguishes those custom features from missing S3 wire semantics.
- It phases SigV4 and XML REST, core bucket/object operations, ListObjectsV2, multipart, versioning/delete markers, policy/security, lifecycle/storage classes, bucket replication, Object Lock, notifications, inventory, and operational acceptance criteria.
- It includes links to official AWS references for the S3 API, listing, multipart limits, versioning, conditional requests, policies, security, lifecycle, replication, Object Lock, storage classes, and notifications.
- Root `README.md` now points to the S3-aligned roadmap and its next implementation milestones. This roadmap edit does not implement the S3 gateway.

## Object storage frontend (2026-12-05)

The user asked to complete the frontend for the single-node object storage milestone. Implemented the browser workflows against the existing authenticated `/api/v1` object endpoints; this did not add S3 protocol support.

- Added object API types and calls for paginated/prefix-filtered listing, binary upload, metadata retrieval, deletion, and download.
- Added an Explorer view opened from each bucket, with object listing, prefix filters, pagination, upload-key editing, metadata details, checksum copy, and delete confirmation.
- Uploads send the selected `File` as a binary request body rather than JSON. Downloads use a readable response stream and write directly to disk where the browser supports the File System Access API; other browsers use a normal browser download fallback.
- The UI shows the server-calculated SHA-256 checksum, object size/type/version, and timestamps. The backend independently verifies chunks when reading them.
- Updated root and frontend READMEs. `npm.cmd run build` passed (TypeScript and Vite); no test suite was added or run.

## Single-node object storage backend review (2026-12-05)

The user asked to check whether backend milestone 4 was complete and finish it if needed. Reviewed the existing custom object API and storage path:

- Direct uploads stream the request body into bounded chunks, calculate per-chunk and full-object SHA-256 values, and publish metadata only after storage confirms the configured durability level.
- Downloads stream stored chunks, support byte ranges, and require the storage node to verify each chunk checksum before serving it. Object metadata includes key, version, size, content type, checksum, and timestamps.
- Owner-scoped metadata and version deletion endpoints already exist; deleting the current version restores the prior available version when one exists.
- `REPLICATION_FACTOR=1` is supported. Added single-node Compose instructions to `Backend/README.md`; no backend code changes were required for this milestone.
- `go test ./...` completed with all packages compiling; packages report no test files. No database-backed or live-node integration flow was run.

## Multipart upload frontend (2026-12-05)

The user asked to implement milestone 5: resumable multipart uploads with retries, completion, abort, and cleanup. The backend multipart endpoints and cleanup worker were already present, so the work connected the frontend to that custom API without adding S3 protocol behavior.

- Added multipart API client types and calls for initiating sessions, reading upload status, sending binary part bodies, completing uploads, and aborting sessions. The existing direct upload path also accepts an abort signal.
- Added a multipart transfer workflow that calculates SHA-256 for each part, reconciles saved part checksums on resume, skips matching parts, retries transient part failures up to three attempts, and submits the ordered checksums for idempotent completion.
- Added a Tailwind upload dialog with progress, retry state, resumable session handling, pause-and-close, and explicit abort. Files at least 16 MiB default to multipart; smaller files can opt in, and empty files use direct upload.
- The Explorer displays saved resumable sessions and offers resume or abort. Local storage contains session/file metadata only; the user must select the original file again to resume. Server sessions expire after 24 hours. The existing maintenance loop checks cleanup every 15 seconds, removes expired/aborted sessions after another 24 hours, and garbage collection later reclaims unreferenced part chunks.
- Updated root, frontend, and backend READMEs and moved the frontend multipart milestone out of the planned list.
- `npm.cmd run build` passed (TypeScript and Vite). Backend behavior was reviewed against its existing endpoints and cleanup worker; no backend code change or database-backed multipart flow was needed for this UI milestone.
## Storage-node reporting and placement view (2026-12-06)

The user asked for milestone 6: node registration, health/capacity reporting, and placement. The backend already registered nodes through authenticated heartbeats, reported stale nodes as offline, and placed replicas on distinct healthy nodes with adequate reported free space. Completed the remaining visibility work and added per-node placement counts.

- Extended `GET /api/v1/nodes` with each node's available and failed replica counts, plus available replicas due for checksum verification. Updated the shared node-list query in the storage service to return the same fields.
- Added typed frontend calls for node status and the authenticated monitoring health summary.
- Added a Storage nodes view accessible from the bucket workspace. It refreshes every 10 seconds and shows healthy/offline status, last heartbeat, used and free capacity, available/failed/verification-due replica counts, and under-replicated chunk count.
- Updated root, frontend, and backend READMEs. Node reporting and placement visibility are documented; the active Nodes page is in the frontend source map.
- Removed the root `.gitignore` exclusion for this history file so it remains available for version control as requested.
- `npm.cmd run build` passed. Backend `go build ./...` passed after redirecting its cache to the writable temp directory because the default Windows Go cache returned access denied. No tests or live database/Compose flow were run.

## Replication integrity and repair review (2026-12-06)

The user asked for milestone 7: track replicas, verify integrity, and restore missing copies. Audited the existing backend and made replica integrity and repair state visible in the node report and console.

- Confirmed `chunk_replicas` tracks the per-node state and last verification timestamp. Storage-node PUT/GET paths calculate SHA-256 and reject corrupt chunks; the API marks unreadable or failed checksum copies as failed.
- Confirmed the maintenance loop schedules stale-replica checksum checks and repairs under-replicated active chunks using a verified source, then records the restored replica. The health endpoint reports under-replicated chunk count.
- Extended node status with available replicas, failed replicas, and available replicas due for periodic checksum verification. The Nodes view surfaces those counts beside capacity and heartbeat health.
- Updated frontend/backend/root documentation and this history. Frontend production build, backend `go build ./...`, `gofmt -d`, and `git diff --check` passed. No tests or live database/Compose repair run was performed.

## Folder uploads (2026-12-06)

The user asked to add folder uploads in the frontend.

- Added an **Upload folder** action in the object explorer with a browser directory picker. It uploads files sequentially and maps each file's folder-relative path into its object key, preserving nested directories; users can optionally add a key prefix.
- Reuses the existing direct upload for smaller files and the multipart transfer/retry/checksum/resume flow for files at least 16 MiB. Saved multipart sessions are matched by bucket, key, filename, size, and modified time when continuing a paused batch.
- Shows folder size/file count, current path, per-part retry/check state, aggregate progress, pause, continue, and completed-file count. Empty folders have no files to create because the object API stores file objects.
- Updated root and frontend READMEs. `npm.cmd run build` passed after removing one unused local discovered by TypeScript. No browser folder-picker or live storage upload flow was run.
## Operations, deployment, and performance documentation (2026-12-06)

The user asked for milestone 8: range downloads, quotas, metrics, deployment, and performance documentation. Audited the existing range, quota, and metrics implementations and documented their exact behavior and limits; added deployment and benchmark runbooks.

- Documented single-range responses (`206`, `Content-Range`) and unsatisfiable ranges (`416`), logical bucket-quota semantics and publication-time enforcement, API metric names/limitations, and Prometheus rate/average-duration queries.
- Added `docs/OPERATIONS.md` with supported single-host deployment topology, HTTPS proxy requirements, secrets, node and replica requirements, readiness, backups, upgrades, and operational limitations. The current Compose design runs one API instance because maintenance loops do not use distributed leader election.
- Added `docs/PERFORMANCE.md` with PowerShell/curl examples for direct uploads, full downloads, range reads, multipart runs, measurement methodology, and a blank results table. No performance figures are claimed because no benchmark was run.
- Bound the published API port to loopback by default using `API_HOST_BIND`, matching the PostgreSQL loopback binding, and linked the guides from the READMEs.
- `docker compose config --quiet` and `git diff --check` passed. Docker printed a warning that its user config was inaccessible, but Compose validation exited successfully. No load test, live deployment, or data benchmark was run.

## Uploading object versions (2026-12-06)

The user asked that re-uploading the same file create the next version. The backend already did this for every successful direct and multipart upload under the same bucket and exact key, even when the content is unchanged. Made versioning visible and accessible in the Explorer.

- Upload completion now confirms the created version number. Object rows expose a History action and show versions newest first.
- Added a typed call to the existing owner-scoped versions endpoint. The history dialog shows version, creation time, size, current status, and allows downloading older versions; it supports loading older pages.
- Documented that bucket plus exact object key defines the version sequence: the same key increments, a different key starts its own sequence. Updated root, backend, frontend READMEs.
- `npm.cmd run build` passed, and `git diff --check` passed. No database-backed upload/version flow was run.

## Versioned object share links (2026-12-06)

The user asked for direct GET access to shared object data with version selection such as `?v=1`.

- Added random 256-bit share tokens. PostgreSQL stores only their SHA-256 digests. Owner-authenticated endpoints create share links and revoke every active link for an exact bucket/key.
- Added public `GET /api/v1/shared/{token}?v={version}`. Omitting `v` serves the latest available version; a positive value selects that version. The route streams object bytes and retains range-download support. Revoked or unknown tokens return 404.
- Added Share actions for current and historical versions in the Explorer. It creates and copies a direct read URL, and **Disable all links** revokes links for the key. Added backend, frontend, root README, and operations security documentation.
- `npm.cmd run build` and `go build ./...` passed. Go build used a writable temp cache after the default cache path returned access denied. No live database migration, link creation, or public download was run.

## Guard missing storage-node counters (2026-12-06)

The user reported a `NodeCard` crash because `replica_count` was missing in the received node payload. Made the three replica counters optional in the frontend API type and render a dash when a node response omits or returns an invalid counter. Current backend responses continue to display localized counts. `npm.cmd run build` passed; no tests were run.

## Move the API host port after a Windows bind failure (2026-12-06)

The user reported Docker could not bind `127.0.0.1:8080`. No process was listening on 8080 and Windows did not report it as excluded. Changed the default published API host port to `8081` while keeping the container port at `8080`; updated `.env.example`, READMEs, and operations/performance command examples. Vite now loads `API_PORT` from the repository-root `.env` so the development proxy follows the Compose port.

- A local bind probe passed on `127.0.0.1:8081`, `docker compose config --quiet` passed (Docker emitted a warning about inaccessible user config), and `npm.cmd run build` passed.

After the user reported the bind error persisted, found Docker Desktop process `com.docker.backend` listening on `127.0.0.1:8081`. Moved the default host port to `18080`; a local bind probe succeeded there. A later verification probe found that port unavailable too, so the current default is `28080`. Updated Compose, `.env.example`, Vite proxy fallback, and active setup/operations/performance docs. Keep the API container's internal port at `8080`.

## Bucket access modes and origin/token controls (2026-12-06)

The user asked for verifiable per-bucket private, public, and protected access, including exact website-origin checks and token-based access.

- Added migrations for `access_mode` (defaults to `private`), exact `allowed_origins`, and hashed bucket access tokens with 30-day expiry and revocation.
- Added owner controls in the bucket list. `public` enables anonymous list/read; `protected` requires `X-Bucket-Token`; `private` disables public reads. Owners can add exact origins, create a token once, and revoke all tokens.
- Added public read route `GET /api/v1/access/buckets/{bucketID}/objects`, with `key` and optional `v` for byte reads, pagination for listing, CORS preflight, byte-range support, and token validation for protected mode. Writes and management stay owner-authenticated.
- CORS origin allowlists apply only to browser requests and do not authenticate curl/server clients. Explicit object share URLs remain key-scoped bearer capabilities in public/protected modes; mode changes revoke old share links and access tokens. Private mode revokes lingering links on save.
- Added origin validation/CORS unit tests. `go test -count=1 ./...`, `go build ./...`, frontend production build, `docker compose config --quiet`, the `127.0.0.1:28080` bind probe, and `git diff --check` passed. Docker printed a warning that its user config was inaccessible, while Compose validation exited successfully. No live database migration or public read was executed here.

## External app integration roadmap (2026-12-06)

The user clarified the goal: other websites and applications should be able to use this project as their object-storage backend. Added [docs/APP_INTEGRATION_ROADMAP.md](docs/APP_INTEGRATION_ROADMAP.md) with the current baseline, phases for the API contract, scoped app credentials, short-lived signed transfers, multipart integration, TypeScript and Go SDKs, CORS guidance, and security/verification acceptance criteria. Updated the root README's project layout and next milestones. The plan keeps the project's API custom and S3-inspired; it does not claim AWS S3 protocol compatibility. Documentation-only change; no tests run.

## External app integration API contract (2026-12-06)

Documented the existing `/api/v1` contract in [docs/API_CONTRACT.md](docs/API_CONTRACT.md): owner, public/protected, share, and multipart routes; authentication distinctions; pagination; versions; checksums; ranges; multipart lifecycle; limits; quotas; CORS; and common errors. Defined future app-credential actions (`objects:list`, `objects:read`, `objects:write`, `objects:delete`, `uploads:multipart`) and selected one bucket per credential for the first implementation. These action permissions are not implemented yet. Linked the contract from the root/backend READMEs and marked roadmap phase 1 complete. Documentation-only change; no tests run.

### Phase 1 frontend/backend contract implementation

The backend now uses explicit response DTOs for paginated object lists, version lists, and multipart initiate/status/part responses. The auth package and frontend types both define the five planned app actions and one-bucket grant shape without issuing or enforcing app credentials. The frontend API client exposes public/protected bucket listing and versioned reads, share-link reads, owner download responses, and typed byte-range requests; multipart status no longer includes `aborted` because abort deletes its session. Updated the API contract, roadmap, and frontend README. No tests or builds were run.

## Trusted backend app credentials (2026-12-06)

The user selected Phase 2: add bucket-scoped, action-limited application credentials for trusted backend services.

- Added owner-only APIs and migrations for named credentials, one-bucket scope, explicit `objects:list`, `objects:read`, `objects:write`, `objects:delete`, and `uploads:multipart` actions, expiry, revocation, rotation, last-used tracking, and lifecycle audit events.
- Credentials use random 256-bit `os_app_` secrets. The database stores only SHA-256 hashes; create and rotation return the secret once with `Cache-Control: no-store`. User session tokens continue to authorize console and owner management routes.
- App credentials authorize only scoped object and multipart routes. The API checks action and bucket/resource scope, limits requests per credential per minute, and enforces a configurable maximum active credential count per bucket. Rate-limit state is process-local and the API contract documents the single-process deployment constraint.
- Added the Tailwind bucket settings UI to create, reveal/copy once, list, rotate, revoke, and review recent audit events. The server returns the active credential count so the console remains accurate when pagination hides older entries.
- Updated the API contract, backend/frontend READMEs, roadmap, and root chat history to describe implemented behavior and distinguish server credentials from public/protected reads and share links. No tests or builds were run.

## Short-lived signed transfer URLs (2026-12-06)

The user selected the roadmap phase for method-bound signed transfers for downloads and direct uploads.

- Added owner/app-authorized URL issuance endpoints. App credentials need `objects:read` to issue download URLs and `objects:write` to issue upload URLs; bucket ownership and credential scope are checked.
- Added HMAC-signed URLs bound to method, owner, bucket, exact key, expiry, and download version. Upload URLs can also bind size, content type, and SHA-256; the server checks the actual body before publishing.
- Download URLs are reusable for their short lifetime and retain range support. Upload URLs are atomically single-use to prevent replay and duplicate object versions; clients request a fresh URL after a failed attempt. Signed URL tokens are redacted from request logs.
- Added bucket-origin CORS/preflight handling, nonce cleanup migration/worker, configurable signing key, URL lifetime cap and public API base URL, plus Compose and `.env.example` settings.
- The frontend console now obtains a signed URL before direct upload/download and sends object bytes without attaching the user session. Multipart uploads remain on their existing authenticated endpoints for the later multipart integration phase.
- Added visible Explorer controls to generate and copy signed GET/PUT URLs, prefill a download URL from an object row, select a version and expiry, and set optional upload size/content-type/SHA-256 constraints. The dialog explains expiry, single-use upload behavior, and the distinction from persistent share links.
- Updated the API contract, deployment/README guidance, roadmap, and chat history. `gofmt` and `git diff --check` were run; no tests or builds were run.

## Frontend organization and usability (2026-12-06)

The user asked to make the console easier to use and reorganize components by responsibility.

- Moved the typed API client and domain types to `Frontend/src/api/`.
- Grouped bucket list and create/delete UI under `features/buckets`, and moved bucket access, application credential, and passkey controls under `features/settings`. Added a shared UI dialog shell.
- Added desktop sidebar entries for storage health and security settings, kept those actions reachable from the compact mobile header, and made each bucket's access mode visible in the list. Reworded the bucket access dialog introduction to explain its controls.
- Updated the frontend README source map. `git diff --check` reported no whitespace errors; no build or tests were run.

## Fix API Docker build (2026-12-06)

The user reported that the API image failed during the Go compile step.

- Reproduced the compiler error locally: `net/url.URL` does not provide `Clone`, but signed-transfer request-log redaction called `r.URL.Clone()` in two middleware paths.
- Copy the URL struct before changing its path so the original request URL remains untouched, and apply the same copy when restoring the route before handler matching.
- The local API `go build` and `docker compose build api` both completed successfully. Docker Desktop required a temporary `DOCKER_CONFIG` because its default config path was inaccessible to the workspace.

## Bucket detail pages, settings, and folder navigation (2026-12-08)

The user asked for buckets to open as dedicated pages, with bucket-specific access policy settings and folder creation in an S3-style console.

- Added browser routes for bucket objects (`/buckets/{bucket-id}`) and settings (`/buckets/{bucket-id}/settings`) with history navigation. The Explorer now renders as page content rather than a full-screen popup.
- Added a bucket Settings tab with bucket ID, creation date, quota, access policy/origins, protected read tokens, app credentials, and a delete action.
- Added create-folder controls, folder marker objects, folder rows and breadcrumbs, navigation into nested key prefixes, empty-folder marker deletion, and current-folder defaults for file and folder uploads.
- Updated the frontend README with the new routes and folder behavior. No build or tests were run.

## Developer API integration guide (2026-12-08)

The user requested a user-facing document that explains how application developers integrate frontend and backend code with ObjectStore APIs and construct URLs.

- Added `docs/DEVELOPER_INTEGRATION_GUIDE.md` with credential choices, exact URL construction, backend app-credential examples, browser signed upload/download flows, CORS, public/protected/share reads, pagination, versions, checksums, ranges, multipart constraints, errors, and project contribution conventions.
- Clarified that app credentials stay on trusted servers, are bucket-scoped without key-prefix restrictions, and multipart part URLs are not currently signed.
- Linked the guide from the root, backend, and frontend READMEs alongside the detailed API contract.
- Documentation-only update; no build or tests were run.

## Pull-only Docker deployment (2026-12-08)

The user requested a fully Docker-based, open-source deployment that can start from pulled images without cloning or building the project. The user selected the MIT License.

- Added a multi-stage frontend image that builds the Vite/Tailwind app and serves it through unprivileged Nginx. Nginx proxies /api/ to the Go API, streams request/response bodies, and caches/compresses static assets.
- Added docker-compose.images.yml for pulling the frontend, API, storage-node, and PostgreSQL images, with health checks, loopback-only host ports by default, and persistent database/object volumes. Kept docker-compose.yml as the source-build developer stack.
- Added a GitHub Actions workflow to publish amd64/arm64 GHCR images on main and v* tags, with BuildKit cache, provenance, and SBOM metadata.
- Added .env.docker.example, docs/CONTAINER_DEPLOYMENT.md, Docker build ignores, and an MIT LICENSE; linked the no-clone flow from the root and component READMEs.
- The GHCR workflow has not been run from GitHub in this workspace. The repository maintainer must push the workflow and make each newly created GHCR package public before anonymous pulls can work. No image build or tests were run locally.

## Fix Docker build workflow Dockerfile paths (2026-12-08)

The user shared a failed GitHub Actions Docker build record reporting `failed to read dockerfile: open Dockerfile: no such file or directory`.

- Updated the workflow to use workspace-relative Dockerfile paths: `Backend/Dockerfile` for the API and storage-node builds, and `Frontend/Dockerfile` for the frontend build. Each build context remains scoped to its service directory.
- The workflow was not run locally; the next GitHub Actions run will confirm the path fix.

## Diagnose unauthorized GHCR pull (2026-12-08)

The user reported `docker pull ghcr.io/ateeshkumar/distributed-object-storage-system-frontend:sha-4a910eb` returning `unauthorized`.

- Checked GitHub Actions run `48091161344` for commit `4a910eb`; the workflow succeeded and all API, storage-node, and frontend image build/push steps passed.
- The GitHub repository is private, so the GHCR packages are not available to anonymous pulls by default. Explained that package visibility must be changed separately from repository visibility, and that anonymous no-clone downloads of the Compose files also require the repository to be public.
- Updated `docs/CONTAINER_DEPLOYMENT.md` with this distinction and the private-package `docker login` alternative. No registry visibility setting was changed.

## GitHub Pages frontend hosting (2026-12-14)

The user asked to set up GitHub hosting for the ObjectStore app.

- Added a GitHub Actions Pages workflow to build and publish the Vite frontend from `main`, with the configured Pages base path and SPA refresh fallback for bucket subpages.
- Updated Vite asset paths and bucket navigation to work under the repository project-site prefix as well as at `/` for local/Docker hosting.
- Added exact-origin API CORS configuration for browser-hosted frontend deployments and passed it through the root Compose stack. Public/protected reads and signed transfers continue to use their existing bucket-specific origin policy.
- Added `docs/GITHUB_PAGES.md` with repository setup, frontend API URL variable, backend CORS/WebAuthn configuration, custom-domain notes, and hosting boundaries. Linked it from the root README.
- Deployment requires selecting **Settings → Pages → Source → GitHub Actions**, setting the `VITE_API_URL` repository variable, and providing a separately hosted HTTPS backend. Pages availability for this repository depends on its visibility and GitHub plan. No remote settings were changed and no workflow run/build/tests were performed.

## Fix GitHub Pages workflow when Pages is not enabled (2026-12-14)

The user shared an Actions failure where `actions/configure-pages` returned `HttpError: Not Found` because GitHub Pages was not enabled for the repository.

- Removed the `configure-pages` API lookup from the build job so building the frontend does not require an existing Pages site.
- The default Vite base path now derives from the repository name. Set the Actions variable `VITE_BASE_PATH=/` when deploying on a custom domain.
- Deployment still requires the one-time setting **Settings → Pages → Build and deployment → Source → GitHub Actions**. No remote settings were changed and no workflow was run.

## Open-source contribution readiness (2026-12-14)

The user asked to make the repository open source and establish contribution policies and maintainer/team conditions.

- Checked GitHub repository metadata: `ateeshkumar/Distributed-Object-Storage-System` is already public, MIT-licensed, and has Issues and pull requests enabled. Its owner is a personal account; GitHub Teams are not available there. The repository has no rulesets configured.
- Added contributor, conduct, security, and support policies; structured bug/feature issue forms; a pull-request template; CODEOWNERS for `@ateeshkumar`; Dependabot schedules; and pull-request CI for Go tests/build and frontend lint/build.
- Added a maintainer guide with recommended `main` rules, required CI checks, private vulnerability reporting setup, and the later organization-team migration path. Linked the policies from README.
- Removed the default Jekyll Pages starter from the working tree because the app uses the Vite Pages workflow. `.git` is read-only in this workspace, so the previously staged Jekyll addition could not be removed from the Git index; run `git add -A` before committing to stage its deletion.
- The connected GitHub tools can read repository metadata but cannot change rulesets or security settings. The maintainer guide records the required Settings steps. No repository visibility change was needed because the remote repository was already public.
