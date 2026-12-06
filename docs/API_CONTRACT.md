# ObjectStore integration API contract

**Contract version:** HTTP API `/api/v1`

**Status:** Implemented endpoint behavior plus a planned app-credential authorization model. The latter is explicitly marked below because app credentials are not implemented yet.

The paginated object and multipart JSON shapes are represented by backend response DTOs and mirrored in the frontend TypeScript API types. The frontend API client exposes owner operations as well as the documented public/protected and share-link reads, including byte ranges.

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
| App credential | **Not implemented** | Planned for trusted application backends; do not use a user token or bucket read token as a substitute for this future API. |

User tokens are issued by `POST /api/v1/auth/register` and `POST /api/v1/auth/login`; both accept `{"email":"...","password":"..."}` and return a bearer token with `expires_at`. Passkey login is also supported by `/api/v1/auth/passkeys/login/options` and `/api/v1/auth/passkeys/login/{challengeID}`. All owner routes below require the user bearer token and enforce ownership. A missing, invalid, or expired user token returns `401`.

### Planned app-credential permissions and scope

When app credentials are added, the first version is defined to grant access to **exactly one bucket per credential**. It will not support multiple-bucket grants or key-prefix restrictions at first. Owners will select explicit actions from this set:

| Action | Intended authority |
| --- | --- |
| `objects:list` | List latest objects and list version history in the credential's bucket. |
| `objects:read` | Read object metadata and bytes, including a selected available version. |
| `objects:write` | Create a new object/version with a direct upload. |
| `objects:delete` | Delete an object version. |
| `uploads:multipart` | Create, inspect, upload parts to, complete, and abort multipart sessions in the credential's bucket. |

These are design commitments for the future app-credential feature, not permissions accepted by current endpoints. Current APIs authorize owner operations through the user token; protected bucket tokens grant only bucket reads. The five actions will not grant bucket creation/deletion, access-policy changes, or share-link administration. CORS is a browser response policy, never an identity or permission check. Public reads do not make writes public.

The planned action-to-operation mapping is:

| Operation | Planned action | Current authorization |
| --- | --- | --- |
| List latest keys or key versions | `objects:list` | Owner token; public/protected readers may list latest keys through the bucket access route. |
| Read metadata, full bytes, range bytes, or a selected version | `objects:read` | Owner token, public bucket policy, protected bucket token, or explicit share token depending on route. |
| Directly upload a new key/version | `objects:write` | Owner token only. |
| Delete an object version | `objects:delete` | Owner token only. |
| Start/status/part/retry/complete/abort a multipart session | `uploads:multipart` | Owner token only. |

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

`allowed_origins` is a list of up to 50 exact `http` or `https` origins (scheme, host, optional port; no paths, wildcards, query, or fragment). An empty list allows any browser origin. Public-read and share endpoints support `OPTIONS`; allowed methods are `GET, OPTIONS`, and allowed request headers are `Accept, Range, X-Bucket-Token`. Browser responses expose `Accept-Ranges`, `Content-Range`, `ETag`, `X-Checksum-SHA256`, and `X-Object-Id`. CORS does not stop curl, server-side clients, or other non-browser HTTP clients.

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
| `POST` | `/api/v1/buckets/{bucketID}/objects?key={key}` | Owner | Stream bytes from the request body and create the next version. `Content-Type` is the stored media type; if missing or invalid, it defaults to `application/octet-stream`. Returns object metadata with `201`. |
| `GET` | `/api/v1/buckets/{bucketID}/objects?prefix=&limit=50&offset=0` | Owner | List latest available object versions. |
| `GET` | `/api/v1/buckets/{bucketID}/objects/versions?key={key}&limit=50&offset=0` | Owner | List available versions for an exact key, newest first. |
| `GET` | `/api/v1/objects/{id}` | Owner | Read metadata for one owned version. |
| `GET` | `/api/v1/objects/{id}/download` | Owner | Stream one owned version; supports a single byte range. |
| `DELETE` | `/api/v1/objects/{id}` | Owner | Delete one version; when deleting the latest version, restore the preceding available version if present. Returns `204`. |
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

Owner downloads, public bucket key reads, and share-link reads accept one standard HTTP range, for example `Range: bytes=0-1023`, `Range: bytes=1024-`, or suffix form `Range: bytes=-512`.

- Full response: `200 OK`, object bytes, `Accept-Ranges: bytes`, `Content-Length`, `ETag`, `X-Checksum-SHA256`, and `X-Object-Id`.
- Satisfiable range: `206 Partial Content`, range bytes, and `Content-Range: bytes start-end/size`.
- Invalid or unsatisfiable range: `416 Range Not Satisfiable` and `Content-Range: bytes */size`.
- Multiple ranges in one header are not supported.

## Multipart uploads

All current multipart endpoints require an owner bearer token. A session is bound to its owner, bucket, and key.

| Method | Path | Behavior |
| --- | --- | --- |
| `POST` | `/api/v1/uploads` | JSON body: `{"bucket_id":"...","key":"...","content_type":"application/octet-stream"}`. Creates an `open` session and returns `upload_id`, `bucket_id`, `key`, `status`, `expires_at`, and `max_part_bytes`. |
| `PUT` | `/api/v1/uploads/{id}/parts/{partNumber}` | Raw non-empty part body; replaces the same part number on retry. Returns `201` with `part_number`, `size_bytes`, and `checksum_sha256`; `ETag` is the quoted part SHA-256. |
| `GET` | `/api/v1/uploads/{id}` | Return session state, `completed_object_id`, expiry, and the ordered uploaded parts with size and checksum. |
| `POST` | `/api/v1/uploads/{id}/complete` | Optional JSON body `{"parts":[{"part_number":1,"checksum_sha256":"..."}]}`. Parts must be consecutive from 1; if the list is provided, it must exactly match uploaded part numbers and checksums. Completion calculates the final checksum and returns the object representation. Repeating completion after success returns the same object while it remains available. |
| `DELETE` | `/api/v1/uploads/{id}` | Abort an open or expired session; returns `204`. An absent session is also idempotently `204`. A completing or completed session returns `409`. |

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
| `400 Bad Request` | Invalid JSON, UUID, key, version, part number, or completion manifest. Invalid pagination numbers themselves use defaults rather than returning `400`. |
| `401 Unauthorized` | Missing/invalid/expired user token, or missing/expired/revoked `X-Bucket-Token` for a protected read. |
| `403 Forbidden` | Browser `Origin` is not allowed by the bucket's CORS policy. This is a browser policy response, not a substitute for authorization. |
| `404 Not Found` | Bucket/object/version/share/session absent, private bucket's public route, or resource not owned by the caller. |
| `409 Conflict` | Duplicate bucket name, access-mode precondition, or invalid multipart state such as completing an already completing session. |
| `410 Gone` | Multipart upload has expired or a completed upload's object is no longer available. |
| `413 Content Too Large` | Object/part limit exceeded or adding the latest object version would exceed bucket quota. |
| `416 Range Not Satisfiable` | Invalid or unsatisfiable single byte range; includes `Content-Range: bytes */size`. |
| `500 Internal Server Error` | Unexpected API/database failure. Response contains a generic `error` description; detailed internals are logged server-side. |
| `503 Service Unavailable` | Required storage durability or object replicas are temporarily unavailable. Retry with backoff where the operation is safe. |
| `429 Too Many Requests` | Reserved for planned app-credential rate limits; current API routes do not emit this status. |

Successful mutations use `201 Created` for new objects, sessions, parts, and share links; `200 OK` for reads and JSON updates; and `204 No Content` for successful deletes/aborts. Multipart completion returns `200 OK` including the completed object.

## Integration guidance

- A website's browser code may use public reads. For protected reads, keep the bucket token behind a trusted backend when it must remain secret; CORS cannot hide a token embedded in JavaScript.
- Use the owner user token only from a trusted backend or the ObjectStore console. Do not ship it in a public browser app.
- For third-party application writes, wait for the scoped app-credential and signed-transfer phases in the [integration roadmap](APP_INTEGRATION_ROADMAP.md). The current owner API is not an app-key API.
- Treat share URLs and bucket read tokens as bearer secrets, use HTTPS in deployment, and revoke them when no longer needed.

