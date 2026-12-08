# External app integration roadmap

## Goal

Let another website or application use ObjectStore as its object-storage backend through a stable, documented API and client libraries. Keep private buckets as the default and make credentials limited, revocable, and safe to use from the right kind of client.

This roadmap targets S3-inspired storage behavior through this project's API. It does not assume AWS S3 wire-protocol compatibility.

## Current baseline

- The v1 contract is documented in [API_CONTRACT.md](API_CONTRACT.md), represented by Go response DTOs and matching frontend TypeScript types, and exposed through frontend services for owner, public/protected, share-link, and signed-transfer operations. App credentials are scoped to one bucket each; signed download and direct-upload URLs are implemented, while signed multipart transfers and SDKs remain future work.
- Owners can set a bucket to `private`, `public`, or `protected` and configure exact website origins.
- Public buckets support anonymous object listing and versioned reads. Protected bucket listing and direct reads require a bucket-scoped `X-Bucket-Token`.
- Bucket read tokens are stored hashed, expire after 30 days, and can be revoked. Changing bucket access mode revokes active bucket tokens and object share links.
- Explicit object share links grant read access to one key's available versions. They work in public or protected mode and are bearer credentials.
- Bucket management stays user-session-only. Trusted backend apps can now use one-bucket app credentials for the selected object and multipart actions. There is no supported client SDK yet.
- CORS origin rules control browser access. They do not authenticate a caller and cannot protect a credential embedded in frontend code.

## Phases

### 1. Define the integration API contract

- **Complete:** [API_CONTRACT.md](API_CONTRACT.md) documents current v1 endpoints, pagination, version selection, checksums, ranges, multipart states, limits, and errors. Go response DTOs and frontend API types/services represent these shapes and access paths.
- **Defined and implemented for app credentials:** explicit actions are `objects:list`, `objects:read`, `objects:write`, `objects:delete`, and `uploads:multipart`; each credential is scoped to one bucket. Multi-bucket and key-prefix scopes are deferred.
- The reference distinguishes public reads, protected bucket-token reads, explicit share links, and authenticated owner operations. The five app actions are enforced on trusted-backend data routes.

**Acceptance:** An app developer can tell which endpoint and permission it needs for each operation without using the interactive console. **Status: complete.** The contract documents the current behavior and enforced app-credential permission model.

### 2. Add app credentials for trusted backends

- Let a bucket owner create a named application credential with selected actions and a bucket scope.
- Show the secret once, store only a cryptographic hash, and support expiry, revocation, rotation, last-used time, and audit events.
- Require credentials on the API server side. Keep the existing user session token for console and owner actions.
- Add rate limits and a maximum active-credential count per bucket or user.

**Acceptance:** A backend service can list, read, upload, or delete only the actions and bucket objects granted to its credential. Revoked and expired credentials fail immediately.

**Status: complete.** The API issues one-time `os_app_` secrets, stores only SHA-256 hashes, enforces one-bucket action grants on object and multipart routes, supports expiry/revocation/rotation and audit history, records last use, caps active credentials per bucket, and applies per-credential request limits.

### 3. Add short-lived signed transfer URLs

- Let an authenticated owner or authorized app credential request a URL for one operation on one bucket/key.
- Bind the signature to the HTTP method, bucket, key, optional version, expiry, and relevant content constraints such as size, content type, or checksum.
- Support download first, then direct upload. Keep expiration short and configurable within a small server-enforced maximum.
- Make signatures replay-safe where practical; never place long-lived app credentials in a URL.
- For browser uploads, the frontend asks its trusted backend for a signed URL. The browser sends bytes to ObjectStore using that URL.

**Acceptance:** A browser can upload or download one authorized object without receiving the app's long-lived secret or an ObjectStore user session token. Expired, modified, wrong-method, or wrong-key URLs fail.

**Status: complete for version-bound downloads and one-use direct uploads.** Multipart part URLs remain in phase 4.

### 4. Support external multipart transfers

- Authorize multipart creation and completion with a scoped app credential or short-lived signed request.
- Issue a short-lived signed URL per part, preserving part retries, checksums, idempotent completion, abort, and cleanup.
- Return resumable session state without exposing credentials for unrelated buckets or objects.

**Acceptance:** A sample app resumes a large upload after interruption, retries a failed part, validates the final checksum, and can abort the session.

### 5. Publish client libraries and examples

- Create a TypeScript client for browsers and Node.js with methods for list, get, upload, delete, version history, and multipart transfer.
- The browser client uses signed transfer URLs for bytes; it does not embed long-lived app credentials.
- Add a Go client for trusted server applications after the HTTP contract stabilizes.
- Provide minimal examples for a website with its own backend, a server-side worker, and a browser-only public-read bucket.
- Publish installation, configuration, error handling, retry, checksum, range, and version examples.

**Acceptance:** A clean sample app can integrate from the documentation without copying ObjectStore's internal code.

### 6. Complete browser-origin and deployment guidance

- Document exact allowed-origin values, preflight behavior, allowed headers/methods, exposed range/checksum headers, and development origins.
- Keep CORS separate from identity and authorization in both code and docs.
- Require HTTPS for production transfers and explain reverse-proxy streaming, request limits, and timeouts.

**Acceptance:** An approved browser origin can use the SDK, an unapproved origin cannot read responses in the browser, and direct HTTP clients still require the configured credential when the bucket is protected.

### 7. Verify security and operational behavior

- Add authorization tests for each action, bucket scope, key prefix, expiry, revocation, and version access.
- Add signed-URL tests for method/key tampering, content constraints, expiry, and replay behavior.
- Add CORS preflight tests for allowed and rejected origins and headers.
- Add PostgreSQL-backed integration tests for credentials, signed URLs, multipart resume, and object versioning.
- Record rate-limit behavior, credential audit events, metrics, and load-test results.

**Acceptance:** The security tests pass, integration examples run against Compose, and benchmark results include the host, node count, replication factor, object sizes, and concurrency.

## Security rules for every phase

1. New buckets start private.
2. CORS is never used as the authorization check.
3. Browser code never receives a long-lived server credential.
4. Credentials are scoped to the minimum bucket and actions needed, stored hashed where they are validated directly, and revocable.
5. Signed transfer URLs are short-lived and constrained to a method and object.
6. Writes remain authenticated even when a bucket allows public reads.
7. Access changes invalidate credentials or links whose permission exceeds the new policy.

## Suggested implementation order

1. Finish and publish the API contract and action-based authorization model.
2. Implement scoped server credentials, revocation, expiry, audit, and rate limits.
3. Implement short-lived signed download and upload URLs.
4. Add signed multipart part transfers.
5. Build the TypeScript SDK and integration examples.
6. Add the Go SDK and run security/integration/load verification.
