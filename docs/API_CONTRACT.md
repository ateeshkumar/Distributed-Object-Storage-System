# ObjectStore integration API contract

**Contract version:** HTTP API `/api/v1`

**Status:** Implemented v1 storage endpoints and owner-managed app credentials with server-side action and bucket-scope enforcement.

The paginated object and multipart JSON shapes are represented by backend response DTOs and mirrored in the frontend TypeScript API types. The frontend API client exposes owner operations, public/protected and share-link reads, byte ranges, and signed transfer flows.

ObjectStore exposes its own S3-inspired HTTP API. It is not AWS S3 wire-protocol compatible, so AWS SDKs and S3 signing conventions are not supported by this contract. The default local API base URL is `http://localhost:28080`; deployments should use HTTPS.

## Compatibility rules

- `/api/v1` is the integration surface. Additive fields and endpoints may be introduced within v1. A change that breaks an existing request, response, or authorization rule requires a new API version.
- JSON response field names and the behaviors below are the contract; internal database and storage-node APIs are not public integration interfaces.
- Object keys are case-sensitive. Encode keys as URL query parameters. A key is required, at most 1,024 bytes, and cannot contain NUL.
- JSON errors use `Content-Type: application/json` and the shape `{"error":"description"}`. Successful object downloads return object bytes, not JSON.

## Identity and authorization

| Caller | Credential | Current scope and allowed use |
| --- | --- | --- |
| Bucket owner / console or trusted service | `Authorization: Bearer <user_access_token>` | Owner's buckets and objects, including writes, deletion, multipart, and access administration. Token lifetime is one hour. |
| Anonymous public reader | None | List latest objects and read available versions only when the bucket is `public`. |
| Protected bucket reader | `X-Bucket-Token: <token>` | List and read one `protected` bucket. Token expires in 30 days and can be revoked. It cannot write or manage objects. |
| Share-link reader | Secret token in `/api/v1/shared/{token}` | Read available versions of one exact bucket/key. The link works only while its bucket is `public` or `protected` and the link has not been revoked. |
| App credential | `Authorization: Bearer <os_app_...>` | Trusted backend access to one bucket and selected object/multipart actions. Expires, can be rotated/revoked, and is rate limited. It cannot manage buckets or share links. |

User tokens are issued by `POST /api/v1/auth/register` and `POST /api/v1/auth/login`; both accept `{"email":"...","password":"..."}` and return a bearer token with `expires_at`. Passkey login is also supported by `/api/v1/auth/passkeys/login/options` and `/api/v1/auth/passkeys/login/{challengeID}`. All owner routes below require the user bearer token and enforce ownership. A missing, invalid, or expired user token returns `401`.

### App-credential permissions and scope

Each app credential grants access to **exactly one bucket**. Multi-bucket grants and key-prefix restrictions are not supported. Owners select explicit actions from this set:

| Action | Granted authority |
| --- | --- |
| `objects:list` | List latest objects and list version history in the credential's bucket. |
| `objects:read` | Read object metadata and bytes, including a selected available version. |
| `objects:write` | Create a new object/version with a direct upload. |
| `objects:delete` | Delete an object version. |
| `uploads:multipart` | Create, inspect, upload parts to, complete, and abort multipart sessions in the credential's bucket. |

These actions are enforced for app credentials on the trusted-backend data routes. Owner operations still use the user's session token; protected bucket tokens grant only bucket reads. The five app actions do not grant bucket creation/deletion, access-policy changes, or share-link administration. CORS is a browser response policy, never an identity or permission check. Public reads do not make writes public.

The action-to-operation mapping is:

| Operation | App action | Current authorization |
| --- | --- | --- |
| List latest keys or key versions | `objects:list` | Owner token or app credential; public/protected bucket readers may list latest keys on the public access route. |
| Read metadata, full bytes, range bytes, or a selected version | `objects:read` | Owner token or app credential; public policy, protected bucket token, or share token on the corresponding read routes. |
| Directly upload a new key/version | `objects:write` | Owner token or app credential scoped to the bucket. |
| Delete an object version | `objects:delete` | Owner token or app credential scoped to the bucket. |
| Start/status/part/retry/complete/abort a multipart session | `uploads:multipart` | Owner token or app credential scoped to the session's bucket. |

### App credentials for trusted backends

App credentials are available for trusted backend services. They are separate from user session tokens and protected bucket read tokens. Every app credential is scoped to one bucket and a non-empty subset of the five actions above; key-prefix restrictions and multi-bucket credentials are not supported. App credentials cannot manage buckets, change access policies, or create/revoke share links.

| Method | Path | Access | Behavior |
| --- | --- | --- | --- |
| `GET` | `/api/v1/buckets/{id}/app-credentials` | Owner | List credential metadata and pagination; secrets and hashes are never returned. |
| `POST` | `/api/v1/buckets/{id}/app-credentials` | Owner | Create a credential. JSON: `{"name":"image-worker","actions":["objects:read","objects:write"],"expires_in_days":90}`. Returns metadata and the secret once with `Cache-Control: no-store`. |
| `POST` | `/api/v1/buckets/{id}/app-credentials/{credentialID}/rotate` | Owner | Replace the secret for an active, unexpired credential; return the new secret once with `Cache-Control: no-store`. The expiration and actions stay unchanged. |
| `DELETE` | `/api/v1/buckets/{id}/app-credentials/{credentialID}` | Owner | Revoke the credential; returns `204`. Repeated revocation is idempotent. |
| `GET` | `/api/v1/buckets/{id}/app-credential-events?limit=50&offset=0` | Owner | List credential creation, rotation, and revocation audit events. |

Credential names must be 1–80 printable characters and unique among non-revoked credentials in a bucket. `expires_in_days` defaults to 90 and must be 1–365. The secret is a randomly generated 256-bit bearer value with an `os_app_` prefix; only its SHA-256 digest is stored. Treat the secret as a password and send it only from a trusted service using `Authorization: Bearer <app-credential>`. The owner console shows the cleartext only in the successful create or rotate response. If that response is lost, rotate the credential to obtain a new secret.

Credential and audit-event lists accept `limit` and `offset`: `limit` defaults to 50 and must be 1–100; `offset` defaults to 0 and must be 0–1,000,000. Invalid or out-of-range values silently use the default. Responses include the effective `limit`, `offset`, and `has_more`; the credential page also includes `max_active_per_bucket`.

The default is at most 10 active credentials per bucket (`APP_CREDENTIAL_MAX_ACTIVE_PER_BUCKET`). App-credential requests are limited to 120 per minute per credential (`APP_CREDENTIAL_REQUESTS_PER_MINUTE`); a rejected request returns `429 Too Many Requests` and `Retry-After: 60`. This limiter is in-memory per API process, so keep one API process per deployment until rate-limit state is shared across instances.

Credential listing includes `created_at`, `expires_at`, `last_used_at`, `rotated_at`, `revoked_at`, and selected actions, plus `max_active_per_bucket` and the current `active_count` in the paginated response. `last_used_at` is updated for each authorized request. Audit records capture create/rotate/revoke events and the action/expiry metadata, never the secret. Rotate resets `last_used_at`; revoke invalidates subsequent requests immediately. Credentials expire automatically at `expires_at`.

For data-plane calls, the server maps each route to one required action: latest-object and version-history listing use `objects:list`; metadata, byte, range, version reads, and download-URL issuance use `objects:read`; direct upload and upload-URL issuance use `objects:write`; version deletion uses `objects:delete`; and every multipart lifecycle endpoint uses `uploads:multipart`. Missing action or a bucket/object/upload outside the credential's bucket returns `403`. Management endpoints still require the owner's one-hour user session token. Public reads, protected `X-Bucket-Token` reads, and share URLs remain distinct paths and do not accept app credentials as substitutes.

### Short-lived signed transfer URLs

Use a signed URL when a browser or other client should transfer one object's bytes without receiving a user session token or long-lived app credential. An owner session can issue a URL for an owned bucket. An app credential can issue one only when it has `objects:read` for a download or `objects:write` for an upload and is scoped to the path's bucket.

| Method | Path | Authorization | Behavior |
| --- | --- | --- | --- |
| `POST` | `/api/v1/buckets/{bucketID}/transfer-urls/download` | Owner or app credential with `objects:read` | Body: `{"key":"reports/report.pdf","version":2,"expires_in_seconds":300}`. Version is optional; omitted selects latest. Returns a short-lived signed `GET` URL bound to the selected version. |
| `POST` | `/api/v1/buckets/{bucketID}/transfer-urls/upload` | Owner or app credential with `objects:write` | Body: `{"key":"reports/report.pdf","size_bytes":1234,"content_type":"application/pdf","checksum_sha256":"<64 lowercase hex characters>","expires_in_seconds":300}`. The size, content type, and checksum fields are optional constraints. Returns a one-use signed `PUT` URL. |
| `GET` | `/api/v1/transfers/{token}` | Signed URL holder | Download the exact key/version in the token; supports a single `Range` header. No other authentication header is needed. |
| `PUT` | `/api/v1/transfers/{token}` | Signed URL holder | Upload raw bytes to the exact bucket/key in the token. No other authentication header is needed. |
| `OPTIONS` | `/api/v1/transfers/{token}` | Browser preflight | Validates the signed method and the bucket's exact-origin policy. |

URL issuance returns `201 Created`, `Cache-Control: no-store`, and a JSON object with `url`, `method`, `expires_at`, required request `headers`, and `single_use`. Transfer URLs default to 300 seconds. `SIGNED_TRANSFER_MAX_TTL_SECONDS` defaults to 900 seconds and configures the server-enforced maximum (allowed configuration range 60–3600 seconds). `PUBLIC_API_BASE_URL` sets the externally reachable base used in returned absolute URLs; set it to the HTTPS API origin/prefix behind a reverse proxy. The HMAC key is `TRANSFER_SIGNING_SECRET` and must be at least 32 bytes.

The URL signature binds HTTP method, bucket, key, expiry, and selected version for downloads. Download tokens can be reused until expiry. Upload tokens additionally bind each supplied content constraint and are atomically marked used before the body is accepted, preventing replay or concurrent duplicate versions. A failed upload attempt consumes its URL; the trusted backend should issue a fresh URL for retry. The server verifies actual body size and SHA-256 before publishing an upload when those constraints were supplied. Signed URL tokens are bearer capabilities; the API redacts them from request logs, and clients must keep them out of analytics and referrer data.

When a browser uses a signed URL, it sends the bytes directly to ObjectStore without an `Authorization` header. CORS uses the bucket's configured `allowed_origins`; an empty list permits any origin. Upload preflight allows `Content-Type` and `X-Checksum-SHA256`; download preflight allows `Range`. The browser must request a new upload URL through its trusted backend after a failed one-use PUT.

## Bucket access modes and public reads

Owners manage buckets at `/api/v1/buckets` and set access using `PUT /api/v1/buckets/{id}/access` with `{"access_mode":"private|public|protected","allowed_origins":["https://app.example.com"]}`.

| Mode | Anonymous bucket route | Explicit share route | Writes and management |
| --- | --- | --- | --- |
| `private` (default) | Not available; returns `404`. | Not available; changing to private revokes links. | Owner bearer token only. |
| `public` | Listing and reads need no token. | Available to anyone holding the share URL. | Owner bearer token only. |
| `protected` | Requires `X-Bucket-Token` for listing and reads. | Available to anyone holding the share URL. | Owner bearer token only. |

`GET /api/v1/access/buckets/{bucketID}/objects` has two forms:

- List latest available versions: `?prefix=images/&limit=50&offset=0`.
- Stream a key: `?key=images/cat.png`; add `&v=2` to select version 2. Omitting `v` selects the latest available version.

This endpoint returns raw object bytes when `key` is present. It never provides write or deletion access. For `protected` buckets, send `X-Bucket-Token` on both listing and key reads. A public bucket does not require the header.

Owners create a protected read token with `POST /api/v1/buckets/{id}/access-tokens`; the response contains `token` and `expires_at`, and the secret is shown once. `DELETE /api/v1/buckets/{id}/access-tokens` revokes all active tokens for that bucket. Changing a bucket's access mode revokes existing bucket tokens and share links.

### CORS

`allowed_origins` is a list of up to 50 exact `http` or `https` origins (scheme, host, optional port; no paths, wildcards, query, or fragment). An empty list allows any browser origin. Public-read and share endpoints support `OPTIONS`; allowed methods are `GET, OPTIONS`, and allowed request headers are `Accept, Range, X-Bucket-Token`. Signed transfer preflight allows only the method bound to that URL (`GET` or `PUT`) plus `OPTIONS`; it permits `Accept`, `Content-Type`, `Range`, and `X-Checksum-SHA256`. Browser responses expose `Accept-Ranges`, `Content-Range`, `ETag`, `X-Checksum-SHA256`, and `X-Object-Id`. CORS does not stop curl, server-side clients, or other non-browser HTTP clients.

## Owner and public endpoint reference

All paths use the `/api/v1` prefix. `{bucketID}` and `{id}` are UUIDs. Use the owner bearer token for every route marked **Owner**.

### Account and service entry points

| Method | Path | Access | Behavior |
| --- | --- | --- | --- |
| `POST` | `/api/v1/auth/register` | Public | Create an account and issue a one-hour user access token. |
| `POST` | `/api/v1/auth/login` | Public | Verify email/password and issue a one-hour user access token. |
| `POST` | `/api/v1/auth/passkeys/login/options` | Public | Start passkey sign-in. |
| `POST` | `/api/v1/auth/passkeys/login/{challengeID}` | Public | Verify the passkey challenge and issue a user access token. |
| `GET` | `/api/v1/health` | Public | API liveness. |
| `GET` | `/api/v1/ready` | Public | PostgreSQL readiness; returns `503` when unavailable. |

Owner passkey enrollment and management routes are `/api/v1/auth/passkeys`, `/api/v1/auth/passkeys/register/options`, `/api/v1/auth/passkeys/register/{challengeID}`, and `/api/v1/auth/passkeys/{credentialID}`; they require the owner bearer token. Storage-node, monitoring, metrics, and internal heartbeat routes are operational interfaces rather than object-storage integration endpoints.

| Method | Path | Access | Behavior |
| --- | --- | --- | --- |
| `GET` | `/api/v1/buckets` | Owner | List the caller's buckets. |
| `POST` | `/api/v1/buckets` | Owner | Create a bucket; accepts `name` and optional `quota_bytes`. |
| `PUT` | `/api/v1/buckets/{id}/access` | Owner | Set access mode and allowed origins. |
| `POST` | `/api/v1/buckets/{id}/access-tokens` | Owner | Issue a 30-day protected read token. |
| `DELETE` | `/api/v1/buckets/{id}/access-tokens` | Owner | Revoke all bucket read tokens; returns `{"revoked":N}`. |
| `DELETE` | `/api/v1/buckets/{id}` | Owner | Delete an owned empty bucket; returns `204`. |
| `POST` | `/api/v1/buckets/{bucketID}/objects?key={key}` | Owner or app credential with `objects:write` | Stream bytes from the request body and create the next version. `Content-Type` is the stored media type; if missing or invalid, it defaults to `application/octet-stream`. Returns object metadata with `201`. |
| `GET` | `/api/v1/buckets/{bucketID}/objects?prefix=&limit=50&offset=0` | Owner or app credential with `objects:list` | List latest available object versions. |
| `GET` | `/api/v1/buckets/{bucketID}/objects/versions?key={key}&limit=50&offset=0` | Owner or app credential with `objects:list` | List available versions for an exact key, newest first. |
| `GET` | `/api/v1/objects/{id}` | Owner or app credential with `objects:read` | Read metadata for one owned version. |
| `GET` | `/api/v1/objects/{id}/download` | Owner or app credential with `objects:read` | Stream one owned version; supports a single byte range. |
| `DELETE` | `/api/v1/objects/{id}` | Owner or app credential with `objects:delete` | Delete one version; when deleting the latest version, restore the preceding available version if present. Returns `204`. |
| `POST` | `/api/v1/objects/{id}/shares` | Owner | Create a key-scoped share; returns `share_id` and `share_path`. Bucket must be public or protected. |
| `DELETE` | `/api/v1/objects/{id}/shares` | Owner | Revoke all share links for that exact bucket/key; returns `{"revoked":N}`. |
| `GET` | `/api/v1/access/buckets/{bucketID}/objects` | Public/protected reader | List latest objects, or stream one key and optional version. |
| `GET` | `/api/v1/shared/{token}?v={version}` | Share-link holder | Stream latest version by default or a selected available version of the link's exact key. |
| `OPTIONS` | `/api/v1/access/buckets/{bucketID}/objects`, `/api/v1/shared/{token}` | Browser preflight | Validate the bucket origin policy and return read-only CORS headers. |

The owner upload body is the raw object data, not multipart form-data. Example: `POST /api/v1/buckets/{bucketID}/objects?key=reports%2Fannual.pdf` with `Content-Type: application/pdf` and file bytes in the body.

## Object representation, pagination, versions, and checksums

An object metadata response has this shape:

```json
{
  "id": "object-uuid",
  "key": "reports/annual.pdf",
  "version": 2,
  "size_bytes": 12345,
  "content_type": "application/pdf",
  "checksum_sha256": "64 lowercase hexadecimal characters",
  "created_at": "2026-12-06T12:00:00Z",
  "updated_at": "2026-12-06T12:00:00Z"
}
```

An upload to the same bucket and exact key creates the next integer version, even if bytes are identical. A different key has its own sequence. Owner metadata/download/delete routes select a version by object `id`; use the versions endpoint to find IDs. Public bucket reads and share links select by `v` (positive integer), with omitted `v` meaning latest. Listing shows only each key's latest available version; version history is newest first.

List and version-history requests accept `limit` and `offset`. Default `limit` is 50; valid range is 1–100. Default `offset` is 0; valid range is 0–1,000,000. Invalid or out-of-range values silently fall back to their defaults. Responses contain `objects` or `versions`, plus the effective `limit`, `offset`, and `has_more` boolean. Listings are ordered by key; `prefix` is a literal, case-sensitive starts-with filter.

The backend computes SHA-256 over the complete object and returns the lowercase hex digest as `checksum_sha256`. Downloads set `X-Checksum-SHA256` and a quoted SHA-256 `ETag`. These identify the full object even on a range response; they are not a checksum of only the returned range. Each multipart part response also provides its own `checksum_sha256` and quoted `ETag`.

## Downloads and byte ranges

Owner and app-credential downloads, public bucket key reads, and share-link reads accept one standard HTTP range, for example `Range: bytes=0-1023`, `Range: bytes=1024-`, or suffix form `Range: bytes=-512`.

- Full response: `200 OK`, object bytes, `Accept-Ranges: bytes`, `Content-Length`, `ETag`, `X-Checksum-SHA256`, and `X-Object-Id`.
- Satisfiable range: `206 Partial Content`, range bytes, and `Content-Range: bytes start-end/size`.
- Invalid or unsatisfiable range: `416 Range Not Satisfiable` and `Content-Range: bytes */size`.
- Multiple ranges in one header are not supported.

## Multipart uploads

Multipart endpoints accept either the owner bearer token or an app credential granting `uploads:multipart`. A session is bound to its owner, bucket, and key; app credentials are checked against that session's bucket on every session operation. Creation additionally checks the request's `bucket_id` against the credential scope.

| Method | Path | Access | Behavior |
| --- | --- | --- | --- |
| `POST` | `/api/v1/uploads` | Owner or app credential with `uploads:multipart` | JSON body: `{"bucket_id":"...","key":"...","content_type":"application/octet-stream"}`. Creates an `open` session and returns `upload_id`, `bucket_id`, `key`, `status`, `expires_at`, and `max_part_bytes`. |
| `PUT` | `/api/v1/uploads/{id}/parts/{partNumber}` | Owner or app credential with `uploads:multipart` | Raw non-empty part body; replaces the same part number on retry. Returns `201` with `part_number`, `size_bytes`, and `checksum_sha256`; `ETag` is the quoted part SHA-256. |
| `GET` | `/api/v1/uploads/{id}` | Owner or app credential with `uploads:multipart` | Return session state, `completed_object_id`, expiry, and the ordered uploaded parts with size and checksum. |
| `POST` | `/api/v1/uploads/{id}/complete` | Owner or app credential with `uploads:multipart` | Optional JSON body `{"parts":[{"part_number":1,"checksum_sha256":"..."}]}`. Parts must be consecutive from 1; if the list is provided, it must exactly match uploaded part numbers and checksums. Completion calculates the final checksum and returns the object representation. Repeating completion after success returns the same object while it remains available. |
| `DELETE` | `/api/v1/uploads/{id}` | Owner or app credential with `uploads:multipart` | Abort an open or expired session; returns `204`. An absent session is also idempotently `204`. A completing or completed session returns `409`. |

Session behavior is `open` → `completing` → `completed`. A transient completion failure resets `completing` to `open`. Open sessions expire after 24 hours and are recorded as `expired`; expired session rows are eventually cleaned up. Abort deletes the session, so it is not returned later as an `aborted` status. A completed session returns `completed_object_id` while retained. The API maintenance worker removes old session records and unreferenced part data.

## Limits and quotas

Defaults are configurable by the API deployment:

| Limit | Default / rule |
| --- | --- |
| Maximum object size | 10 GiB (`MAX_OBJECT_BYTES`), applies to direct and completed multipart objects. |
| Maximum multipart part size | 64 MiB (`MAX_PART_BYTES`). |
| Multipart part number | 1–10,000; parts must be consecutive from 1 at completion. |
| Minimum part size | No separate minimum; each uploaded part must be non-empty. |
| Direct upload staging chunk | 8 MiB (`CHUNK_BYTES`); this is internal streaming granularity, not a client part requirement. |
| Object key | 1,024 bytes maximum, non-empty, no NUL. |
| Bucket name | 3–63 lowercase letters, digits, dots, or hyphens; begins and ends with a letter or digit. |
| Allowed CORS origins | At most 50 exact origins. |
| Multipart session lifetime | 24 hours. |
| Bucket quota | Optional `quota_bytes`; usage is the sum of each key's latest available version, so replacing a key counts the replacement size rather than all history. |

A deployment may override size limits; clients should use `max_part_bytes` returned by multipart initiation and handle `413` responses. Non-empty writes also require the configured number of healthy storage-node replicas; if durability is temporarily below that level, the API returns `503` and the client may retry.

## Error responses

| Status | Meaning and typical cases |
| --- | --- |
| `400 Bad Request` | Invalid JSON, UUID, key, version, part number, transfer constraints, or completion manifest. Invalid pagination numbers themselves use defaults rather than returning `400`. |
| `401 Unauthorized` | Missing/invalid/expired user or app credential, or missing/expired/revoked `X-Bucket-Token` for a protected read. |
| `403 Forbidden` | App credential lacks the required action or bucket scope; signed URL method/header does not match; or browser `Origin` is not allowed by the bucket's CORS policy. CORS is a browser policy response, not a substitute for authorization. |
| `404 Not Found` | Bucket/object/version/share/session absent, private bucket's public route, or resource not owned by the caller. |
| `409 Conflict` | Duplicate bucket/credential name, signed download constraints do not match the selected version, access-mode precondition, or invalid multipart state such as completing an already completing session. |
| `410 Gone` | Multipart upload or signed URL has expired; a single-use upload URL has already been consumed; or a completed upload's object is no longer available. |
| `413 Content Too Large` | Object/part limit exceeded or adding the latest object version would exceed bucket quota. |
| `416 Range Not Satisfiable` | Invalid or unsatisfiable single byte range; includes `Content-Range: bytes */size`. |
| `500 Internal Server Error` | Unexpected API/database failure. Response contains a generic `error` description; detailed internals are logged server-side. |
| `503 Service Unavailable` | Required storage durability or object replicas are temporarily unavailable. Retry with backoff where the operation is safe. |
| `429 Too Many Requests` | App credential exceeded its configured per-minute request limit; includes `Retry-After: 60`. |

Successful mutations use `201 Created` for new objects, sessions, parts, and share links; `200 OK` for reads and JSON updates; and `204 No Content` for successful deletes/aborts. Multipart completion returns `200 OK` including the completed object.

## Integration guidance

- A website's browser code may use public reads. For protected reads, keep the bucket token behind a trusted backend when it must remain secret; CORS cannot hide a token embedded in JavaScript.
- Use the owner user token only from a trusted backend or the ObjectStore console. Do not ship it in a public browser app.
- Trusted backend services can use app credentials to request scoped signed transfer URLs. Their browser clients can then upload or download without receiving a long-lived app secret; never place that secret in browser code. See the [integration roadmap](APP_INTEGRATION_ROADMAP.md).
- Treat share URLs and bucket read tokens as bearer secrets, use HTTPS in deployment, and revoke them when no longer needed.

