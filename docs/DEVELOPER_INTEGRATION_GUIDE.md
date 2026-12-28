# ShardNest Developer Integration Guide

This guide shows how to connect a website or service to ShardNest, construct API URLs, choose credentials, transfer bytes, and extend the API implementation. It uses the current `/api/v1` contract. For the complete route table, limits, and response fields, see [API_CONTRACT.md](API_CONTRACT.md).

ShardNest has an S3-inspired object model, but it does **not** implement the AWS S3 wire protocol. Use the HTTP endpoints documented here; AWS SDKs and AWS signing rules do not apply.

## 1. Choose the right integration path

| Need | Use | Keep the credential where? |
| --- | --- | --- |
| Manage buckets, access settings, credentials, and owner data | User session token | ShardNest console or a trusted server. Do not ship an owner token in a public website. |
| Let a trusted service list, write, read, or delete in one bucket | App credential with the required actions | Trusted server environment or secret manager only. |
| Let a browser upload or download one object | Short-lived signed transfer URL requested by your server | The long-lived app credential stays on your server; the browser gets only the short-lived URL. |
| Publish read-only data | Public bucket route or an explicit share link | No credential for public data; share links are bearer secrets. |
| Give a private website read-only access | Protected bucket read token | Treat the token as a bearer secret. Keep it behind your server if it must not be visible to browser users. |

An app credential grants one bucket and selected actions. It does not restrict object-key prefixes. If your product has per-user folders or tenants, your own backend must validate which keys each signed-in user may access before asking ShardNest for a transfer URL.

## 2. Base URL and URL construction

All public integration endpoints start with `/api/v1`. The local Compose API base is `http://localhost:28080`; deployed integrations should use HTTPS. Set `PUBLIC_API_BASE_URL` to the externally reachable API origin or reverse-proxy prefix so issued absolute transfer URLs point to the correct host. The console's optional `VITE_API_URL` is a public frontend setting, not a place for secrets.

Existing deployment and integration environment variables retain their `OBJECTSTORE_` names for compatibility.

Construct paths and query strings with URL APIs. Object keys are case-sensitive and must be 1–1,024 UTF-8 bytes with no NUL character. Encode keys as query parameters; do not concatenate an unescaped key into a URL.

```ts
const url = new URL(`/api/v1/buckets/${encodeURIComponent(bucketID)}/objects`, apiBaseURL)
url.searchParams.set('key', objectKey) // encodes spaces, slashes, ?, #, and Unicode safely
```

For list calls, use `URLSearchParams` for `prefix`, `limit`, and `offset`. A prefix is a literal, case-sensitive starts-with filter. The API returns JSON for metadata and list operations, but object downloads and uploads transfer raw bytes.

## 3. Credentials, permissions, and headers

Send credentials in headers, never in a query string, except for the short-lived transfer token that is part of the signed URL itself.

```http
Authorization: Bearer <user-session-or-app-credential>
X-Bucket-Token: <protected-read-token>
Content-Type: application/json
Accept: application/json
```

App credentials use these explicit actions:

| Action | Allows |
| --- | --- |
| `objects:list` | List latest keys and version history |
| `objects:read` | Read metadata and bytes; issue download URLs |
| `objects:write` | Upload objects; issue upload URLs |
| `objects:delete` | Delete an object version |
| `uploads:multipart` | Start, inspect, send parts, complete, and abort multipart uploads |

App credentials cannot create buckets, change bucket policy, or manage share links. Those operations require the bucket owner's user token. Public/protected read tokens are read-only and are not substitutes for app credentials. App credentials also have expiry, revocation, rotation, a per-bucket active limit, and a per-minute request limit; see the contract for defaults and configuration.

## 4. Trusted-backend examples

Set server-only configuration in your backend environment. Do not prefix an app secret with `VITE_`, `NEXT_PUBLIC_`, or another browser-exposed environment-variable prefix.

```text
OBJECTSTORE_API_BASE_URL=https://storage.example.com
OBJECTSTORE_BUCKET_ID=your-bucket-uuid
OBJECTSTORE_APP_CREDENTIAL=os_app_secret_from_your_secret_manager
```

### List objects

```ts
const baseURL = process.env.OBJECTSTORE_API_BASE_URL!.replace(/\/$/, '')
const apiRoot = `${baseURL}/api/v1`
const bucketID = process.env.OBJECTSTORE_BUCKET_ID!
const credential = process.env.OBJECTSTORE_APP_CREDENTIAL!

const listURL = new URL(`${apiRoot}/buckets/${encodeURIComponent(bucketID)}/objects`)
listURL.search = new URLSearchParams({
  prefix: 'reports/',
  limit: '50',
  offset: '0',
}).toString()

const response = await fetch(listURL, {
  headers: {
    Authorization: `Bearer ${credential}`,
    Accept: 'application/json',
  },
})
if (!response.ok) throw new Error(`ShardNest list failed: ${response.status}`)
const page = await response.json() as {
  objects: Array<{ id: string; key: string; version: number; size_bytes: number; checksum_sha256: string }>
  limit: number
  offset: number
  has_more: boolean
}
```

Keep requesting pages while `has_more` is true, increasing `offset` by the returned `limit`. The API defaults to 50 entries and accepts 1–100. Listings contain only the latest available version for each key.

### Upload directly from a trusted backend

The owner/app direct upload endpoint accepts the object bytes as the request body. It is not `multipart/form-data`.

```ts
const uploadURL = new URL(`${apiRoot}/buckets/${encodeURIComponent(bucketID)}/objects`)
uploadURL.searchParams.set('key', objectKey)

const response = await fetch(uploadURL, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${credential}`,
    'Content-Type': 'application/pdf',
    Accept: 'application/json',
  },
  body: fileBytes, // raw bytes; use a streaming request for large server-side files
})
if (!response.ok) throw new Error(`ShardNest upload failed: ${response.status}`)
const object = await response.json() as { id: string; key: string; version: number; checksum_sha256: string }
```

An upload to the same bucket and exact key creates the next version, even if the bytes are unchanged. Store the returned `id`, `version`, and `checksum_sha256` when your application needs to reference or verify that upload.

### Read metadata, versions, and bytes

Use `GET /api/v1/objects/{objectID}` for metadata. Use `GET /api/v1/buckets/{bucketID}/objects/versions?key=...&limit=50&offset=0` with `objects:list` to find versions; each version has its own object ID. Download a selected owner/app version with `GET /api/v1/objects/{objectID}/download` and `objects:read`.

Downloads return bytes, not JSON. They include `X-Checksum-SHA256`, `ETag`, `Content-Length`, and `Accept-Ranges`. The checksum describes the complete object, including on a range response. A single range such as `Range: bytes=0-1023` returns `206` and `Content-Range`; unsatisfiable ranges return `416`. Multiple ranges are not supported.

## 5. Browser uploads and downloads with signed URLs

Use this pattern when the browser should transfer bytes directly to ShardNest without receiving an app credential:

1. The signed-in browser asks **your backend** to start an upload or download.
2. Your backend authenticates the application user, checks their bucket/key permissions, and requests a signed URL from ShardNest using its server-side app credential.
3. Your backend returns the short-lived transfer details to the browser with `Cache-Control: no-store`.
4. The browser sends bytes to the signed URL. It does not send the app credential or owner token to that URL.

### Backend: request an upload URL

```ts
async function createShardNestUploadURL(input: {
  key: string
  size: number
  contentType: string
}) {
  const response = await fetch(
    `${baseURL}/api/v1/buckets/${encodeURIComponent(bucketID)}/transfer-urls/upload`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${credential}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        key: input.key,
        size_bytes: input.size,
        content_type: input.contentType,
        expires_in_seconds: 300,
      }),
    },
  )
  if (!response.ok) throw new Error(`Could not issue upload URL: ${response.status}`)
  return response.json() as Promise<{
    url: string
    method: 'PUT'
    expires_at: string
    headers: Record<string, string>
    single_use: boolean
  }>
}
```

An optional `checksum_sha256` can bind the URL to a known lowercase SHA-256 digest. If a constraint is supplied, the browser must send the matching body/header. Avoid buffering a very large file in browser memory just to calculate a checksum; use the streaming or multipart approach appropriate to your application.

### Browser: upload the selected file

Your backend might expose an application route such as `POST /api/uploads/sign`. That route should validate the user's session, allowed bucket, key prefix, file size, and content type before calling `createShardNestUploadURL` above. Return the signed response with `Cache-Control: no-store`.

```ts
async function uploadFile(file: File, key: string) {
  const issueResponse = await fetch('/api/uploads/sign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ key, size: file.size, contentType: file.type || 'application/octet-stream' }),
  })
  if (!issueResponse.ok) throw new Error('Your server could not authorize this upload.')
  const signed = await issueResponse.json() as {
    url: string
    method: 'PUT'
    headers: Record<string, string>
  }

  const uploadResponse = await fetch(signed.url, {
    method: signed.method,
    headers: signed.headers,
    body: file,
  })
  if (!uploadResponse.ok) throw new Error(`Upload failed: ${uploadResponse.status}`)
  return uploadResponse.json() as Promise<{ id: string; key: string; version: number; checksum_sha256: string }>
}
```

The PUT URL is single-use. If a network failure occurs, ask your backend for a new URL and retry; do not retry the same URL. The URL defaults to a 300-second lifetime and the server enforces its configured maximum. A download URL is reusable until expiry and can be issued with a specific `version`.

For a download, your backend calls `POST /api/v1/buckets/{bucketID}/transfer-urls/download` with `{"key":"reports/report.pdf","version":2,"expires_in_seconds":300}` and the same server-only authorization header. It returns the signed URL details to the browser. The browser can then stream the response to a save picker in supported browsers:

```ts
const issueResponse = await fetch('/api/downloads/sign', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  credentials: 'same-origin',
  body: JSON.stringify({ key: 'reports/report.pdf', version: 2 }),
})
if (!issueResponse.ok) throw new Error('Your server could not authorize this download.')
const signed = await issueResponse.json() as { url: string; method: 'GET' }

const downloadResponse = await fetch(signed.url, {
  method: signed.method,
  headers: { Accept: 'application/octet-stream' },
})
if (!downloadResponse.ok || !downloadResponse.body) throw new Error('Download failed.')

// Streaming avoids buffering the whole object in browser memory.
const file = await window.showSaveFilePicker({ suggestedName: 'report.pdf' })
await downloadResponse.body.pipeTo(await file.createWritable())
```

For a small object, `await downloadResponse.blob()` is a simpler fallback, but it buffers the complete object in browser memory. Signed download responses include the object checksum in `X-Checksum-SHA256`; validate it if your application requires end-to-end verification.

### CORS for browser transfers

For a browser to call a signed transfer URL, the bucket owner must allow the exact website origin in the bucket settings, for example `https://app.example.com` (include the scheme and non-default port; do not add a path or wildcard). An empty origin list permits any browser origin. CORS only controls browser access; it does not authenticate requests or stop curl/server clients. Use the normal application session and backend checks to authorize who may obtain a URL.

## 6. Public, protected, and shared reads

These are separate read paths; choosing one does not expose write or bucket-management operations.

```ts
// Public bucket: no auth header.
const apiBaseURL = import.meta.env.VITE_API_URL ?? ''
const apiRoot = `${apiBaseURL.replace(/\/$/, '')}/api/v1`
const publicURL = new URL(`${apiRoot}/access/buckets/${encodeURIComponent(bucketID)}/objects`, window.location.origin)
publicURL.searchParams.set('key', objectKey)
publicURL.searchParams.set('v', '2') // optional; omit to read latest
const publicResponse = await fetch(publicURL)

// Protected bucket: token is read-only and bucket-specific.
const protectedResponse = await fetch(publicURL, {
  headers: { 'X-Bucket-Token': bucketReadToken },
})

// Explicit share: GET /api/v1/shared/{shareToken}?v=2
const shareURL = new URL(`${apiRoot}/shared/${encodeURIComponent(shareToken)}`, window.location.origin)
shareURL.searchParams.set('v', '2')
const sharedResponse = await fetch(shareURL)
```

For public/protected listing, omit `key` and pass `prefix`, `limit`, and `offset`. A share URL grants reads to one exact bucket/key; treat its token like a password and revoke links when no longer needed. A protected token must not be embedded in public JavaScript if it is expected to remain secret.

## 7. Multipart uploads

Use multipart for large or resumable uploads. The lifecycle is:

1. `POST /api/v1/uploads` with JSON `{ "bucket_id": "...", "key": "...", "content_type": "..." }`.
2. `PUT /api/v1/uploads/{uploadID}/parts/{partNumber}` with each non-empty raw part body. Retrying the same part number replaces that part.
3. `GET /api/v1/uploads/{uploadID}` to resume and inspect uploaded part checksums.
4. `POST /api/v1/uploads/{uploadID}/complete` with the ordered part/checksum manifest (when supplied).
5. `DELETE /api/v1/uploads/{uploadID}` to abort an open upload.

The session expires after 24 hours; part numbers are consecutive from 1, with a maximum of 10,000. Use the `max_part_bytes` returned when the session starts. Multipart routes require an owner token or an app credential with `uploads:multipart`. **The current API does not issue signed URLs for individual multipart parts.** Do not send an app credential to browser code; for an external website, proxy multipart requests through your trusted backend or use direct signed PUT uploads where file size permits.

## 8. Errors and retry behavior

JSON errors have the shape `{"error":"description"}`. Preserve the HTTP status; do not rely only on matching error text.

| Status | Typical response |
| --- | --- |
| `400` | Invalid JSON, key, version, URL constraints, or part manifest |
| `401` | Missing, expired, or invalid user/app/bucket credential |
| `403` | Missing app action, wrong bucket scope, signed constraint mismatch, or denied browser origin |
| `404` | Missing resource, not-owned resource, or a private bucket's public route |
| `409` | Duplicate name or invalid multipart state |
| `410` | Expired upload session/URL or already-consumed one-use upload URL |
| `413` | Object/part size or bucket quota exceeded |
| `416` | Invalid or unsatisfiable byte range |
| `429` | App credential rate limit; respect `Retry-After` |
| `503` | Required storage durability is temporarily unavailable |

Retry safe reads and transient `503` responses with backoff. A signed PUT is single-use, so request a fresh URL before retrying. Avoid automatically replaying direct uploads if the client cannot tell whether the server accepted the previous request; use object metadata/listing or a fresh upload strategy to determine state.

## 9. Extend the ShardNest frontend/backend

The repository implementation follows the same contract:

### Frontend

- Put shared response/request types in `Frontend/src/api/types.ts`.
- Put JSON endpoint helpers in `Frontend/src/api/client.ts`. Build query strings with `URLSearchParams`; encode path identifiers with `encodeURIComponent`; use the existing `ApiError` behavior.
- Object-body operations are binary HTTP, not JSON. Use the existing raw-response and streaming upload/download helpers rather than passing bytes through the JSON request helper.
- Put user-interface code in the matching `Frontend/src/features/*` area and page composition under `Frontend/src/pages/*`. Keep credentials out of `VITE_*` variables and browser bundles.

### Backend

- Add route handlers to the responsible package under `Backend/internal/` and register them in that package's `RegisterRoutes` function.
- Register public routes directly in `Backend/cmd/api/main.go`, owner-only management routes in the `RequireAuth` group, and owner-or-app data routes in the `RequireUserOrApp` group. Public reads and signed transfers have separate authorization checks.
- For an app-authorized endpoint, define the required action and scope in `Backend/internal/auth/app_access.go`; do not assume that checking the bearer token alone verifies the correct action or bucket.
- Decode and validate request fields, enforce ownership/scope before accessing data, use typed response DTOs, and return the contract's JSON error form. Stream object bytes directly and keep them out of JSON or temporary in-memory buffers where possible.
- Add a new numbered SQL file under `Backend/migrations/` for schema changes. Each file must contain one SQL statement. Migrations are embedded, applied in filename order at startup, and checksum-verified; do not edit a migration that may already have been applied.
- Update `docs/API_CONTRACT.md`, matching frontend types/helpers, relevant READMEs, and this guide when an endpoint, permission, response, limit, or URL behavior changes. Breaking changes require a new `/api/vN` contract.

Useful local commands:

```powershell
# Start PostgreSQL, API, and storage nodes
docker compose up --build -d

# Run the Vite frontend
cd Frontend
npm.cmd run dev

# Build the frontend
npm.cmd run build

# From Backend, build or test Go packages
go build ./...
go test ./...
```

For deployment, HTTPS, proxy configuration, secrets, backups, and health checks, see [OPERATIONS.md](OPERATIONS.md). For exact routes and contract limits, see [API_CONTRACT.md](API_CONTRACT.md).
