# [Feature or integration name]

> API version: `/api/v1`  
> Last updated: YYYY-MM-DD  
> Audience: [owner console / trusted backend / browser client]

## Overview

Describe the user goal, the ShardNest resources involved, and the expected result.

## Before you start

- API base URL: `https://storage.example.com`
- Required bucket ID: `<bucket-id>`
- Authentication: [owner bearer token / app credential / bucket token / public]
- Required app actions: [list actions or `none`]
- Keep long-lived secrets in a trusted backend or secret manager.

## Request flow

Describe the steps in order, including which requests run in the browser and which run on the server.

1. [Authenticate or verify application user]
2. [Validate bucket, key, content type, size, and permissions]
3. [Call the ShardNest endpoint]
4. [Handle the response and persist required IDs/checksums]

## Endpoints

| Method | Path | Auth / action | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/...` | [credential / action] | [what it does] |

## Example request

```bash
curl -X GET "${API_BASE_URL}/api/v1/..." \
  -H "Authorization: Bearer ${OBJECTSTORE_APP_CREDENTIAL}" \
  -H "Accept: application/json"
```

Replace this example with a complete request showing required headers, query parameters, and JSON body or raw byte body.

## Response

Document the success status, response headers, and a representative response body. For byte downloads, document range and checksum headers.

```json
{
  "id": "..."
}
```

## Limits and errors

| Status | Client behavior |
| --- | --- |
| `400` | [Fix request input] |
| `401` / `403` | [Refresh or correct credentials and action scope] |
| `404` / `409` | [Handle missing resource or state conflict] |
| `413` / `416` | [Respect object, part, or range constraints] |
| `429` / `503` | [Respect Retry-After and retry safe operations with backoff] |

## Browser and CORS notes

Document exact allowed origins, whether the browser uses public/protected reads or a signed transfer URL, and which credentials must stay server-side.

## Verification checklist

- [ ] Owner and app-credential authorization behave as documented.
- [ ] Wrong bucket, missing action, and invalid input return expected errors.
- [ ] Upload/download bytes and checksums are verified.
- [ ] Expiry, retries, and multipart state are handled.
- [ ] `docs/API_CONTRACT.md` and the ShardNest developer guide are updated.
