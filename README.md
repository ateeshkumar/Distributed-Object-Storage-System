# ObjectStore

ObjectStore is a learning project for building an S3-inspired distributed object storage system. It has a React + TypeScript storage console styled with Tailwind CSS and a Go REST API backed by PostgreSQL. Storage nodes and distribution are planned as the system grows.

> **Current status:** The Go API connects to PostgreSQL, applies versioned migrations, supports user registration and login, and provides owner-scoped bucket endpoints. Object upload/download, storage nodes, and replication are still planned.

## Project layout

```text
.
├── Backend/     Go API, PostgreSQL metadata, and storage services
├── Frontend/    React + Vite application
└── Distributed_Object_Storage_Project_Roadmap.docx
```

## Prerequisites

- Go version specified in `Backend/go.mod`
- Docker with Docker Compose
- Node.js and npm (for the frontend)

## Start PostgreSQL

From the project root, start the local PostgreSQL service:

```powershell
docker compose -f Backend/deployments/docker/docker-compose.yml up -d
```

The Compose file binds PostgreSQL to localhost and uses development-only credentials. Do not use them in a deployed environment.

## Run the backend

In a PowerShell terminal, set the local database URL and a development JWT signing secret, then start the API:

```powershell
cd Backend
$env:DATABASE_URL = "postgres://objectstore:objectstore_dev@localhost:5432/objectstore?sslmode=disable"
$env:JWT_SECRET = "local-dev-only-change-this-secret-1234567890"
go run ./cmd/api
```

At startup, the API connects to PostgreSQL, creates `schema_migrations` if needed, and applies pending SQL migrations. Migration files are embedded in the API binary and each must contain one SQL statement. Applying migrations on API startup is for this early development stage; a deployed system should run them as a separate release step.

### Health endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Confirms the API process is running |
| `GET` | `/api/v1/ready` | Checks PostgreSQL connectivity; returns `503` if the database is unavailable |

### Authentication endpoints

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/v1/auth/register` | Create an account and receive a bearer token |
| `POST` | `/api/v1/auth/login` | Sign in and receive a bearer token |

Both endpoints accept JSON with `email` and `password`. Passwords must be 8–72 bytes. Passwords are stored as bcrypt hashes. Access tokens use HS256 and expire after one hour. `JWT_SECRET` must be at least 32 bytes and should be kept out of source control.

Example registration and bucket request from a second PowerShell terminal:

```powershell
$body = @{ email = "dev@example.com"; password = "correct-horse-battery" } | ConvertTo-Json
$session = Invoke-RestMethod -Method Post -Uri "http://localhost:8080/api/v1/auth/register" -ContentType "application/json" -Body $body
$headers = @{ Authorization = "Bearer $($session.access_token)" }

Invoke-RestMethod -Method Post -Uri "http://localhost:8080/api/v1/buckets" -Headers $headers -ContentType "application/json" -Body (@{ name = "my-files" } | ConvertTo-Json)
```

### Bucket endpoints

All bucket endpoints require `Authorization: Bearer <access_token>`. The API scopes queries to the authenticated user's ID.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/buckets` | List only the current user's buckets |
| `POST` | `/api/v1/buckets` | Create a bucket; accepts `name` and optional `quota_bytes` |
| `DELETE` | `/api/v1/buckets/{id}` | Delete an owned empty bucket |

Bucket names must be 3–63 lowercase letters, numbers, dots, or hyphens; they must start and end with a letter or number. A duplicate name for the same user returns `409`, as does deleting a non-empty bucket.

## Run the frontend

In another terminal, run:

```powershell
cd Frontend
npm.cmd install
npm.cmd run dev
```

Vite prints the local development URL in the terminal. The dev server proxies `/api/*` calls to the Go API at `http://localhost:8080`. The console supports registration, login, and authenticated bucket management.

## Planned backend milestones

1. Implement single-node object storage with streaming and SHA-256 checksums.
2. Add resumable multipart uploads.
3. Add storage nodes, replication, integrity checks, and repair.
4. Add monitoring, deployment, failure scenarios, and performance documentation.

See `Distributed_Object_Storage_Project_Roadmap.docx` for the full project blueprint and acceptance checklist.


