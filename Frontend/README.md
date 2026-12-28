# ShardNest frontend

The storage console uses React, TypeScript, Vite, and Tailwind CSS v4. It supports account registration and password or device-passkey login, private bucket management, a storage-node health/capacity view, and a bucket object explorer with file/folder upload, resumable multipart uploads, downloads, metadata, SHA-256 checksums, and deletion.

## Run locally

Start the backend and PostgreSQL first, following the root `README.md`. Then run:

```powershell
npm.cmd install
npm.cmd run dev
```

Open the public developer guide from the console sidebar, at `http://doc.localhost:5173`, or on the same origin at `/docs`. For a custom domain, point `doc.<domain>` at the frontend service; `/docs` remains available as a same-origin path.

To run the frontend together with the API, PostgreSQL, and storage nodes from prebuilt Docker images, follow [Container Deployment](../docs/CONTAINER_DEPLOYMENT.md). The container serves the built static frontend with Nginx and proxies API and object byte streams to the backend, so a source checkout is not required.

Vite proxies `/api/*` requests to the API host port configured by `API_PORT` in the root `.env` file (default `28080`), so local development does not need a separate CORS setup. Owners can set each bucket to private, public, or protected from its access control. Protected reads require a 30-day `X-Bucket-Token`; exact allowed website origins are an extra browser filter, not authentication. Public and protected buckets can also issue revocable, key-scoped version share links. The frontend stores the short-lived bearer token in `sessionStorage` and clears it when you sign out. After signing in, open a bucket to browse, filter, upload, download, inspect metadata, or delete its objects. Uploading again to the same object key creates the next version, even for identical content; use **History** on an object row to inspect, download, or share earlier versions. **Share** creates a direct GET link for a version, such as `/api/v1/shared/{token}?v=1`; anyone holding the link can read that key's available versions until you choose **Disable all links**. Treat share URLs like credentials. Use **Upload folder** to send every file in a selected folder; nested relative paths become object-key paths, and an optional prefix can be added. Files upload sequentially, with large files using bounded multipart parts, per-part SHA-256 checksums, automatic retries, and resumable sessions. The browser saves only session metadata in local storage; to resume an interrupted large file, select the same file again. Smaller files use the regular binary upload path. Downloads stream to disk in browsers that support the File System Access API. Other browsers use a Blob fallback that buffers the full download in browser memory, so use a supported browser for very large downloads. The API calculates and returns each object's SHA-256 checksum, which is shown in the explorer and metadata panel. After signing in, use **Passkeys** to add or remove a device passkey. Browsers require HTTPS for passkeys except on `localhost`; the local Vite origin is `http://localhost:5173`.

Opening a bucket now navigates to a full page at `/buckets/{bucket-id}` instead of opening the object explorer as a popup. Use the **Objects** and **Settings** tabs to switch between stored data and bucket configuration. Settings include the access policy, allowed origins, protected read tokens, one-bucket application credentials, bucket details, and bucket deletion. **Create folder** adds an empty folder marker; folder rows are navigable, uploads start with the current folder path, and an empty marker folder can be removed from inside it.

Opening a bucket now navigates to a full page at `/buckets/{bucket-id}` instead of opening the object explorer as a popup. Use the **Objects** and **Settings** tabs to switch between stored data and bucket configuration. Settings include the access policy, allowed origins, protected read tokens, one-bucket application credentials, bucket details, and bucket deletion. **Create folder** adds an empty folder marker; folder rows are navigable, uploads start with the current folder path, and an empty marker folder can be removed from inside it.

## Build and lint

```powershell
npm.cmd run build
npm.cmd run lint
```

## Source layout

The typed frontend API client in `src/api/client.ts` follows the v1 contract. It covers owner workflows and exposes public/protected bucket reads, share-link reads, version selection, and range requests. Bucket access settings include app-credential creation, permission selection, expiry, rotation, revocation, and audit history. Show generated secrets only to trusted server operators; never embed them in browser application code. See the [Developer Integration Guide](../docs/DEVELOPER_INTEGRATION_GUIDE.md), [API contract](../docs/API_CONTRACT.md), and [integration roadmap](../docs/APP_INTEGRATION_ROADMAP.md).

The console obtains short-lived signed URLs with its owner session, then sends small direct uploads and downloads to the API without the session token. Use **Transfer URL** in the Explorer to generate and copy a temporary GET or PUT URL; object rows can prefill download key/version. Upload URLs can bind size, content type, and checksum and are single-use. External browser applications should request URLs through their own trusted backend and must not put app credentials in browser code.

```text
src/
- api/                Typed API client and shared API/domain types
- app/                App shell and session routing
- assets/             Frontend images and static assets
- components/
  - layout/           Brand and layout elements
  - ui/               Shared controls, dialogs, and icons
- features/
  - auth/             Registration, password/passkey sign-in, WebAuthn helpers
  - buckets/          Bucket list and bucket create/delete controls
  - multipart/        Multipart transfer, resumable sessions, upload dialog
  - objects/          Object checksums and folder upload controls
  - settings/         Bucket access, app credentials, and passkey settings
  - replication/      Reserved for replication controls
- pages/
  - Buckets/          Bucket workspace
  - Explorer/         Bucket object browser and transfer workflows
  - Nodes/            Node health, capacity, and replication health
  - Dashboard/        Planned
  - Uploads/          Planned
  - Monitoring/       Planned
- hooks/              Reserved for shared React hooks
- store/              Reserved for shared client state
- utils/              Formatting and validation helpers
```

The current console implements authentication, bucket management, direct and resumable object workflows, and storage-node health/capacity reporting. The Nodes view refreshes every 10 seconds and shows available, failed, and verification-due replicas per node alongside cluster under-replication. Replication controls, dashboards, and detailed monitoring screens remain planned.
