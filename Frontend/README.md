# ObjectStore frontend

The storage console uses React, TypeScript, Vite, and Tailwind CSS v4. It supports account registration and password or device-passkey login, private bucket management, and a bucket object explorer with binary uploads, downloads, metadata, SHA-256 checksums, and deletion.

## Run locally

Start the backend and PostgreSQL first, following the root `README.md`. Then run:

```powershell
npm.cmd install
npm.cmd run dev
```

Vite proxies `/api/*` requests to `http://localhost:8080`, so local development does not need a separate CORS setup. The frontend stores the short-lived bearer token in `sessionStorage` and clears it when you sign out. After signing in, open a bucket to browse, filter, upload, download, inspect metadata, or delete its objects. Upload requests send the selected `File` as a binary body; downloads stream to disk in browsers that support the File System Access API. Other browsers use a Blob fallback that buffers the full download in browser memory, so use a supported browser for very large objects. The API calculates and returns each object's SHA-256 checksum, which is shown in the explorer and metadata panel. After signing in, use **Passkeys** to add or remove a device passkey. Browsers require HTTPS for passkeys except on `localhost`; the local Vite origin is `http://localhost:5173`.

## Build and lint

```powershell
npm.cmd run build
npm.cmd run lint
```

## Source layout

```text
src/
├── app/              App shell and session routing
├── assets/           Frontend images and starter assets
├── components/
│   ├── ui/           Shared controls and icons
│   ├── layout/       Brand and layout elements
│   └── storage/      Bucket display components
├── features/
│   ├── auth/         Registration, password/passkey sign-in, and passkey settings
│   ├── objects/      Reusable object and checksum controls
│   ├── multipart/    Planned
│   └── replication/  Planned
├── pages/
│   ├── Buckets/      Bucket workspace
│   ├── Dashboard/    Planned
│   ├── Explorer/     Bucket object explorer page
│   ├── Uploads/      Planned
│   ├── Nodes/        Planned
│   └── Monitoring/  Planned
├── hooks/            Reserved for shared React hooks
├── services/         Backend API client
├── store/            Reserved for shared client state
├── types/            API and domain types
└── utils/            Formatting and validation helpers
```

The current console implements authentication, bucket management, and direct object storage workflows. Multipart uploads, replication controls, dashboard, storage-node, and monitoring screens remain planned.
