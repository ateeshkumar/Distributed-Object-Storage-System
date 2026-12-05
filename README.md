# ObjectStore

ObjectStore is a learning project for building an S3-inspired distributed object storage system. The roadmap describes a React + TypeScript frontend and a Go REST API, with PostgreSQL metadata and storage nodes planned as the system grows.

> **Current status:** The Go API connects to PostgreSQL through a connection pool, applies versioned migrations at startup, and exposes health and readiness endpoints. Bucket operations, object uploads, storage nodes, and replication are still planned.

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

The Compose file uses development-only credentials. Do not use them in a deployed environment.

## Run the backend

In a PowerShell terminal, set the local database URL and start the API:

```powershell
cd Backend
$env:DATABASE_URL = "postgres://objectstore:objectstore_dev@localhost:5432/objectstore?sslmode=disable"
go run ./cmd/api
```

At startup, the API connects to PostgreSQL, creates `schema_migrations` if needed, and applies any pending SQL migrations. Migration files are embedded in the API binary and must each contain one SQL statement. The connection pool allows up to 10 connections.

### Current endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Confirms the API process is running |
| `GET` | `/api/v1/ready` | Checks PostgreSQL connectivity; returns `503` if the database is unavailable |

The initial migrations create `users`, `buckets`, and `objects` tables. Bucket CRUD and object operations are future work.

## Run the frontend

In another terminal, run:

```powershell
cd Frontend
npm install
npm run dev
```

Vite prints the local development URL in the terminal.

## Planned backend milestones

1. Add authentication and bucket operations.
2. Implement single-node object storage with streaming and SHA-256 checksums.
3. Add resumable multipart uploads.
4. Add storage nodes, replication, integrity checks, and repair.
5. Add monitoring, deployment, failure scenarios, and performance documentation.

See `Distributed_Object_Storage_Project_Roadmap.docx` for the full project blueprint and acceptance checklist.
