# ObjectStore

ObjectStore is a learning project for building an S3-inspired distributed object storage system. The project roadmap describes a React + TypeScript frontend and a Go REST API, with PostgreSQL metadata and storage nodes planned as the system grows.

> **Current status:** The backend currently exposes a basic health endpoint. PostgreSQL integration, buckets, object uploads, storage nodes, replication, and the storage dashboard are planned work and are not implemented yet.

## Project layout

```text
.
├── Backend/     Go API
├── Frontend/    React + Vite application
└── Distributed_Object_Storage_Project_Roadmap.docx
```

## Prerequisites

- Go version specified in `Backend/go.mod`
- Node.js and npm

## Run the backend

In a terminal, run:

```powershell
cd Backend
go run .
```

The API listens on `http://localhost:8080`.

### Current endpoint

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Returns the API health status as JSON |

Example response:

```json
{"status":"ok"}
```

## Run the frontend

In another terminal, run:

```powershell
cd Frontend
npm install
npm run dev
```

Vite prints the local development URL in the terminal.

## Planned backend milestones

1. Connect PostgreSQL and add database migrations.
2. Implement bucket creation, listing, and deletion.
3. Store and retrieve objects through streaming I/O.
4. Add multipart uploads, storage nodes, replication, and repair.
5. Add monitoring and operational documentation.

See `Distributed_Object_Storage_Project_Roadmap.docx` for the full project blueprint and acceptance checklist.
