# ObjectStore frontend

The storage console uses React, TypeScript, Vite, and Tailwind CSS v4. It supports account registration and password or device-passkey login, private bucket management, a storage-node health/capacity view, and a bucket object explorer with file/folder upload, resumable multipart uploads, downloads, metadata, SHA-256 checksums, and deletion.

## Run locally

Start the backend and PostgreSQL first, following the root `README.md`. Then run:

```powershell
npm.cmd install
npm.cmd run dev
```

Vite proxies `/api/*` requests to the API host port configured by `API_PORT` in the root `.env` file (default `28080`), so local development does not need a separate CORS setup. Owners can set each bucket to private, public, or protected from its access control. Protected reads require a 30-day `X-Bucket-Token`; exact allowed website origins are an extra browser filter, not authentication. Public and protected buckets can also issue revocable, key-scoped version share links. The frontend stores the short-lived bearer token in `sessionStorage` and clears it when you sign out. After signing in, open a bucket to browse, filter, upload, download, inspect metadata, or delete its objects. Uploading again to the same object key creates the next version, even for identical content; use **History** on an object row to inspect, download, or share earlier versions. **Share** creates a direct GET link for a version, such as `/api/v1/shared/{token}?v=1`; anyone holding the link can read that key's available versions until you choose **Disable all links**. Treat share URLs like credentials. Use **Upload folder** to send every file in a selected folder; nested relative paths become object-key paths, and an optional prefix can be added. Files upload sequentially, with large files using bounded multipart parts, per-part SHA-256 checksums, automatic retries, and resumable sessions. The browser saves only session metadata in local storage; to resume an interrupted large file, select the same file again. Smaller files use the regular binary upload path. Downloads stream to disk in browsers that support the File System Access API. Other browsers use a Blob fallback that buffers the full download in browser memory, so use a supported browser for very large downloads. The API calculates and returns each object's SHA-256 checksum, which is shown in the explorer and metadata panel. After signing in, use **Passkeys** to add or remove a device passkey. Browsers require HTTPS for passkeys except on `localhost`; the local Vite origin is `http://localhost:5173`.

## Build and lint

```powershell
npm.cmd run build
npm.cmd run lint
```

## Source layout

The typed frontend API client in `src/services/api.ts` follows the v1 contract. It covers owner workflows and exposes public/protected bucket reads, share-link reads, version selection, and range requests. Bucket access settings include app-credential creation, permission selection, expiry, rotation, revocation, and audit history. Show generated secrets only to trusted server operators; never embed them in browser application code. See the [API contract](../docs/API_CONTRACT.md) and [integration roadmap](../docs/APP_INTEGRATION_ROADMAP.md).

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
│   ├── objects/      Object, checksum, and folder upload controls
│   ├── multipart/    Multipart transfer, resumable session storage, and upload dialog
│   └── replication/  Planned
├── pages/
│   ├── Buckets/      Bucket workspace
│   ├── Dashboard/    Planned
│   ├── Explorer/     Bucket object explorer page
│   ├── Uploads/      Planned
│   ├── Nodes/        Node health, capacity, placement counts, and cluster replication health
│   └── Monitoring/  Planned
├── hooks/            Reserved for shared React hooks
├── services/         Backend API client
├── store/            Reserved for shared client state
├── types/            API and domain types
└── utils/            Formatting and validation helpers
```

The current console implements authentication, bucket management, direct and resumable object workflows, and storage-node health/capacity reporting. The Nodes view refreshes every 10 seconds and shows available, failed, and verification-due replicas per node alongside cluster under-replication. Replication controls, dashboards, and detailed monitoring screens remain planned.
