# ShardNest

ShardNest is a learning project for building an S3-inspired distributed object storage system. It has a React + TypeScript storage console styled with Tailwind CSS and a Go REST API backed by PostgreSQL, with separate local-disk storage nodes for replicated object chunks.

## See it in action

[![ShardNest developer guide preview](docs/assets/shardnest-developer-guide.png)](ShardNest-walkthrough.mp4)

[Watch the 34-second walkthrough](ShardNest-walkthrough.mp4) to see bucket management, object browsing, scoped credentials, storage-node health, and the API guide.

The developer guide is available from the console sidebar and at `/docs`. Local development also serves it at `http://doc.localhost:5173`; on a custom domain, route `doc.<domain>` to the frontend service. The guide indexes all 45 registered `/api/v1` method/path operations and walks through authentication, object transfer, versioning, multipart uploads, and deployment.

> **Current status:** The backend includes registration/login, owner-scoped buckets, one-bucket app credentials with action checks, expiry/revocation/rotation/audit/limits, short-lived signed download and one-use upload URLs, versioned objects, streamed uploads/downloads, byte ranges, resumable multipart uploads, SHA-256 chunk validation, authenticated storage-node heartbeats, capacity-aware replica placement, background repair, and metrics. The Tailwind frontend supports bucket and app-credential management, object browsing, folder upload with preserved relative paths, node health/capacity/placement reporting, binary and resumable multipart uploads, downloads, metadata, checksums, prefix filtering, and deletion. The published-image Compose stack starts the frontend, API, PostgreSQL, and three storage nodes.

## Project layout

```text
.
├── Backend/       Go API, PostgreSQL metadata, migrations, and storage services
├── Frontend/      React + TypeScript + Vite console styled with Tailwind CSS
├── docker-compose.yml  Source-build stack for local development
├── docker-compose.images.yml  Pull-only stack for the frontend and backend
├── .github/workflows/publish-containers.yml  Multi-platform GHCR publishing
├── LICENSE  MIT open-source license
├── docs/               API contract, developer and container guides, operations, and roadmap
├── CHAT_HISTORY.md     Portable conversation and implementation handoff
└── Distributed_Object_Storage_Project_Roadmap.docx
```

The backend API and storage-node executable are built from [Backend/Dockerfile](Backend/Dockerfile); the frontend image builds the React app and serves it through unprivileged Nginx. The [container workflow](.github/workflows/publish-containers.yml) publishes multi-platform images to GHCR. To publish only the static console, follow the [GitHub Pages frontend deployment](docs/GITHUB_PAGES.md). See [Container Deployment](docs/CONTAINER_DEPLOYMENT.md) for the no-clone setup, [Backend/README.md](Backend/README.md) for backend configuration and routes, and [Frontend/README.md](Frontend/README.md) for the frontend source map. `CHAT_HISTORY.md` records implementation decisions and handoff notes.

## Open-source contributions

The repository is MIT-licensed. Contributions use GitHub issues and pull requests; read [CONTRIBUTING.md](CONTRIBUTING.md), the [Code of Conduct](CODE_OF_CONDUCT.md), [Support](SUPPORT.md), and [Security Policy](SECURITY.md) first. The [Open Source Maintainer Guide](docs/OPEN_SOURCE_MAINTAINER_GUIDE.md) covers branch rules and maintainer setup. Pull requests run backend Go checks and frontend lint/build checks through GitHub Actions.

For external application integrations, start with the [Developer Integration Guide](docs/DEVELOPER_INTEGRATION_GUIDE.md), then use the [v1 API contract](docs/API_CONTRACT.md) as the exact endpoint reference and the [integration roadmap](docs/APP_INTEGRATION_ROADMAP.md) for future work. Trusted backend app credentials and short-lived signed download/upload URLs are available; SDKs and signed multipart transfers remain future work. The API is S3-inspired and does not implement the AWS S3 protocol.

## Prerequisites

- Go version specified in `Backend/go.mod`
- Docker with Docker Compose
- Node.js and npm (for the frontend)

## Run published images without cloning

Download the small deployment files and start the published stack; no source checkout or local build is required. Follow [Container Deployment](docs/CONTAINER_DEPLOYMENT.md) for the Windows, Linux, and macOS commands, secret configuration, public deployment, updates, and persistence details. The GHCR images become anonymously pullable after the first successful publish and one-time public visibility setup.

## Build the full stack from source with Docker Compose

Install Docker Desktop with Compose, then run this from the project root:

```powershell
docker compose up --build -d
docker compose ps
```

The source Compose file builds both Go executables, starts PostgreSQL, waits for database readiness, starts the API, then starts three storage nodes. The API applies embedded migrations at startup. After the containers become healthy, the API is at `http://localhost:28080`; run the Vite frontend separately for source development. For the single-node object-storage mode, see [Backend/README.md](Backend/README.md) for the `REPLICATION_FACTOR=1` Compose command.

The default database password and signing tokens are for local development only. To override them, copy `.env.example` to `.env` and change the values before starting. PostgreSQL is published only on `127.0.0.1:5433` and the API only on `127.0.0.1:28080` by default; change `POSTGRES_PORT` or `API_PORT` if those host ports are occupied. The frontend Vite proxy reads `API_PORT` from the root `.env` file. The API connects to PostgreSQL over the Compose network on port `5432`, and storage-node ports are internal to that network. Passkeys default to the local Vite origin `http://localhost:5173` with relying-party ID `localhost`; set `WEBAUTHN_ORIGIN` and `WEBAUTHN_RP_ID` to your deployed HTTPS frontend origin and host when deploying. See [docs/OPERATIONS.md](docs/OPERATIONS.md) for deployment and backup guidance.

Stop the containers while keeping persistent data with `docker compose down`. `docker compose down -v` also removes the PostgreSQL and storage-node data volumes.

### Run the API outside Docker (auth and bucket development)

For Go development, start only PostgreSQL with `docker compose up -d postgres`, then run the API from `Backend`:

```powershell
cd Backend
$env:DATABASE_URL = "postgres://objectstore:objectstore_dev@localhost:5433/objectstore?sslmode=disable"
$env:JWT_SECRET = "local-dev-only-change-this-secret-1234567890"
$env:INTERNAL_TOKEN = "local-dev-internal-token-change-this-1234567890"
$env:TRANSFER_SIGNING_SECRET = "local-dev-transfer-signing-secret-1234567890"
$env:PUBLIC_API_BASE_URL = "http://localhost:8080"
go run ./cmd/api
```

This host-run mode is useful for authentication and bucket changes. Non-empty object and multipart-part writes also require at least `REPLICATION_FACTOR` healthy storage nodes registered with the API; use the full Compose stack for an end-to-end local setup.

### Health endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Confirms the API process is running |
| `GET` | `/api/v1/ready` | Checks PostgreSQL connectivity; returns `503` if the database is unavailable |
| `GET` | `/api/v1/monitoring/health` | Authenticated database, node, and replication health summary |
| `GET` | `/metrics` | Prometheus text metrics for API requests and response bytes |

### Authentication endpoints

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/v1/auth/register` | Create an account and receive a bearer token |
| `POST` | `/api/v1/auth/login` | Sign in and receive a bearer token |
| `POST` | `/api/v1/auth/passkeys/login/options` | Start account-independent passkey sign-in |
| `POST` | `/api/v1/auth/passkeys/login/{challengeID}` | Verify the passkey and issue a bearer token |
| `GET` | `/api/v1/auth/passkeys` | List passkeys for the authenticated account |
| `POST` | `/api/v1/auth/passkeys/register/options` | Begin enrolling a passkey |
| `POST` | `/api/v1/auth/passkeys/register/{challengeID}` | Complete passkey enrollment |
| `DELETE` | `/api/v1/auth/passkeys/{credentialID}` | Remove an owned passkey |

Account registration and password login accept JSON with `email` and `password`. Passwords must be 8–72 bytes and are stored as bcrypt hashes. Access tokens use HS256 and expire after one hour. `JWT_SECRET` must be at least 32 bytes and should be kept out of source control.

Passkey enrollment is available from the signed-in workspace's **Passkeys** control. At sign-in, users can choose a passkey without entering an email. The platform authenticator requires user verification and a discoverable credential; the browser/device may use Face ID, Windows Hello, a fingerprint, or the device screen lock. The server stores the public credential and never receives biometric data. Passkeys require a secure context (`localhost` for development or HTTPS when deployed). Set `WEBAUTHN_RP_ID` to the frontend host and `WEBAUTHN_ORIGIN` to its exact origin, including scheme and port when present. The default local values are `localhost` and `http://localhost:5173`.

Example registration and bucket request from PowerShell:

```powershell
$body = @{ email = "dev@example.com"; password = "correct-horse-battery" } | ConvertTo-Json
$session = Invoke-RestMethod -Method Post -Uri "http://localhost:28080/api/v1/auth/register" -ContentType "application/json" -Body $body
$headers = @{ Authorization = "Bearer $($session.access_token)" }

$bucket = Invoke-RestMethod -Method Post -Uri "http://localhost:28080/api/v1/buckets" -Headers $headers -ContentType "application/json" -Body (@{ name = "my-files" } | ConvertTo-Json)
```

### Bucket endpoints

Bucket management endpoints require `Authorization: Bearer <access_token>`. The API scopes owner operations to the authenticated user's ID; public read access is controlled separately by each bucket's access mode.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/buckets` | List only the current user's buckets |
| `POST` | `/api/v1/buckets` | Create a bucket; accepts `name` and optional `quota_bytes` |
| `PUT` | `/api/v1/buckets/{id}/access` | Set `private`, `public`, or `protected` mode and exact allowed origins |
| `POST` | `/api/v1/buckets/{id}/access-tokens` | Create a 30-day protected-mode read token; shown once |
| `DELETE` | `/api/v1/buckets/{id}/access-tokens` | Revoke all protected-mode read tokens |
| `DELETE` | `/api/v1/buckets/{id}` | Delete an owned empty bucket |

Bucket names must be 3–63 lowercase letters, numbers, dots, or hyphens; they must start and end with a letter or number. A duplicate name for the same user returns `409`, as does deleting a non-empty bucket.

Buckets default to `private`. **Public** allows anonymous listing and reads; **protected** requires `X-Bucket-Token` and can additionally restrict browser origins. Configure origins as exact values such as `https://app.example.com` (one per line, with scheme and optional port). The public read route is `GET /api/v1/access/buckets/{bucketID}/objects`: omit `key` to list, or set `key` and optional `v=1` to stream a version. CORS only affects browser JavaScript; it is not authentication. A deliberately created object share URL is a separate key-scoped bearer capability in public or protected mode. Private mode blocks public bucket routes and revokes outstanding bucket tokens and object share links.

### Object endpoints

Owner object routes require a bearer token and enforce bucket ownership. Direct upload sends the object bytes as the request body; the key is URL-encoded in the `key` query parameter. Public share URLs are the exception and require a secret share token.

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/v1/buckets/{bucketID}/objects?key={key}` | Stream an object into replicated, SHA-256-checked chunks |
| `GET` | `/api/v1/buckets/{bucketID}/objects?prefix=&limit=50&offset=0` | List latest object versions with pagination |
| `GET` | `/api/v1/buckets/{bucketID}/objects/versions?key={key}` | List versions of one object key |
| `GET` | `/api/v1/objects/{id}` | Read object metadata |
| `GET` | `/api/v1/objects/{id}/download` | Stream object bytes; supports one HTTP `Range` |
| `GET` | `/api/v1/access/buckets/{bucketID}/objects?key={key}&v=1` | Public or token-protected read; omit `key` to list latest objects |
| `POST` | `/api/v1/objects/{id}/shares` | Create a public read link for the object's key |
| `DELETE` | `/api/v1/objects/{id}/shares` | Revoke all public links for the object's key |
| `GET` | `/api/v1/shared/{token}?v=1` | Publicly stream the selected object version; omit `v` for latest |
| `DELETE` | `/api/v1/objects/{id}` | Delete a version and restore the preceding version if needed |
| `GET` | `/api/v1/nodes` | List storage-node status and capacity |

Example upload and range download:

```powershell
$file = "./sample.bin"
$key = [uri]::EscapeDataString("reports/sample.bin")
$object = Invoke-RestMethod -Method Post -Uri "http://localhost:28080/api/v1/buckets/$($bucket.id)/objects?key=$key" -Headers $headers -ContentType "application/octet-stream" -InFile $file
Invoke-WebRequest -Method Get -Uri "http://localhost:28080/api/v1/objects/$($object.id)/download" -Headers $headers -OutFile "./download.bin"
```

Object version identity is the exact bucket and object key. Each successful upload to the same key creates the next version, even if the bytes are identical; a different key starts a separate version sequence. The Explorer shows the current version, reports the version number after upload, and provides **History** to list and download older versions. **Share** creates a direct read URL such as `http://localhost:28080/api/v1/shared/{token}?v=1` for public and protected buckets; anyone with the link can read available versions of that key. Use **Disable all links** to revoke the key's share links. Share URLs are bearer credentials.

### Multipart upload endpoints

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/v1/uploads` | Create an upload session with `bucket_id`, `key`, and optional `content_type` |
| `PUT` | `/api/v1/uploads/{id}/parts/{partNumber}` | Stream and replace an individual part (up to configured part size) |
| `GET` | `/api/v1/uploads/{id}` | Resume by reading session status and uploaded part checksums |
| `POST` | `/api/v1/uploads/{id}/complete` | Validate ordered parts and publish the object idempotently |
| `DELETE` | `/api/v1/uploads/{id}` | Abort an open session |

Uploads expire after 24 hours. The defaults are a 10 GiB object limit, 64 MiB part limit, 8 MiB direct-upload chunk size, and two healthy replicas per chunk. Object bytes are held on named node volumes; unreferenced chunks are reclaimed after 24 hours.

## Run the frontend

In another terminal, run:

```powershell
cd Frontend
npm.cmd install
npm.cmd run dev
```

Vite prints the local development URL in the terminal. The dev server proxies `/api/*` calls to the Go API using the root `.env` file's `API_PORT` (default `28080`). The console supports registration, login, bucket management, and object browsing, direct or resumable multipart upload, folder upload with nested object-key paths, download, metadata, checksum, and deletion workflows. Multipart sessions retry failed parts, verify SHA-256 checksums, and can resume after closing the dialog or browser by selecting the same file from the **Resumable uploads** panel. Downloads stream to disk in browsers with the File System Access API; other browsers use a memory-buffered fallback.

## Planned next milestones

1. Add the TypeScript SDK and signed multipart transfers for trusted application integrations; see [docs/APP_INTEGRATION_ROADMAP.md](docs/APP_INTEGRATION_ROADMAP.md).
2. Add Prometheus/Grafana dashboards.
3. Run the documented load/failure procedure and record measured benchmarks.

See `Distributed_Object_Storage_Project_Roadmap.docx` for the full project blueprint and acceptance checklist.
See [docs/PERFORMANCE.md](docs/PERFORMANCE.md) for reproducible throughput and range-download measurements. No benchmark numbers are claimed until the procedure is run on a recorded host and topology.


