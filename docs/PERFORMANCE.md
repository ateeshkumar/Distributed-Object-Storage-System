# Performance and range-download measurements

This document gives a repeatable way to measure direct uploads and range downloads against a running ObjectStore stack. It contains a procedure and a results template; no throughput or latency numbers are claimed because no benchmark was run for this checkout.

## What is measured

- **Direct upload:** elapsed client time for the binary object POST, including API streaming, SHA-256 calculation, node writes, and configured replication acknowledgements.
- **Range download:** elapsed client time and returned byte count for a single HTTP byte range. The API responds with `206 Partial Content` and `Content-Range`; an unsatisfiable range responds with `416` and `Content-Range: bytes */<object-size>`.
- **Full download:** elapsed client time and returned byte count for comparison with a partial read.
- **Multipart upload:** end-to-end time from the frontend upload dialog, including part hashing, part requests, retries, and completion. Record file size and part count from the dialog/backend configuration.

The download API supports one range per request: explicit (`bytes=0-1048575`), open-ended (`bytes=1048576-`), and suffix (`bytes=-1048576`). Multiple ranges in one header are rejected. The storage nodes verify chunk checksums before returning bytes, including when the API requests a range within a chunk. A range returns only the requested client bytes, while checksum validation reads each touched storage chunk in full; record both the range size and the chunk size when interpreting disk I/O.

Bucket quota failures occur at object publication and return `413`; quotas measure logical bytes in current available versions, not physical replicated bytes or incomplete upload staging. Include quota rejection and a successful replacement in acceptance measurements if those paths matter to the deployment.

## Prepare a repeatable run

1. Use a dedicated test account and bucket. Do not run benchmarks against production data or while normal users are active.
2. Record the Git revision, OS, CPU, RAM, storage type, Docker version, node count, replication factor, chunk size, object limit, and part limit.
3. Start the same Compose topology for every comparison. Wait for the API readiness check and all expected storage nodes to report healthy.
4. Generate test files before timing. Use at least one object smaller than `CHUNK_BYTES`, one spanning several chunks, and one large enough to exercise multipart upload. Use the same files for each topology.
5. Run at least 30 sequential repetitions per case before reporting p95. For a short smoke run with fewer samples, report every raw time and omit percentile claims. Measure concurrency separately and increase it gradually; do not mix concurrency results with the sequential baseline.
6. Repeat with `REPLICATION_FACTOR=1` and the normal replicated topology only when comparing those deployment modes. Explain that they provide different durability levels.

## Windows PowerShell examples

Set these values to an existing test account's token and bucket. Create the data file before measuring; this example creates a 128 MiB zero-filled file outside the timed upload request.

```powershell
$baseUrl = "http://127.0.0.1:18080"
$accessToken = "<test-account-access-token>"
$bucketId = "<test-bucket-id>"
$filePath = Join-Path $env:TEMP "objectstore-bench-128MiB.bin"
$stream = [System.IO.File]::Create($filePath)
$stream.SetLength(128MB)
$stream.Dispose()
```

Time a direct upload and keep the returned object ID for download cases:

```powershell
$objectKey = "bench/$([guid]::NewGuid()).bin"
$escapedKey = [uri]::EscapeDataString($objectKey)
$responsePath = Join-Path $env:TEMP "objectstore-bench-response.json"
$timing = curl.exe -sS -o $responsePath -w "status=%{http_code} seconds=%{time_total} bytes=%{size_upload}" `
  -X POST `
  -H "Authorization: Bearer $accessToken" `
  -H "Content-Type: application/octet-stream" `
  --data-binary "@$filePath" `
  "$baseUrl/api/v1/buckets/$bucketId/objects?key=$escapedKey"
$object = Get-Content -Raw $responsePath | ConvertFrom-Json
$timing
$objectId = $object.id
```

Measure a 1 MiB range and a full download. `-o NUL` discards response data while curl reports the response code, elapsed time, and downloaded bytes.

```powershell
curl.exe -sS -o NUL -w "status=%{http_code} seconds=%{time_total} bytes=%{size_download}`n" `
  -H "Authorization: Bearer $accessToken" `
  -H "Range: bytes=0-1048575" `
  "$baseUrl/api/v1/objects/$objectId/download"

curl.exe -sS -o NUL -w "status=%{http_code} seconds=%{time_total} bytes=%{size_download}`n" `
  -H "Authorization: Bearer $accessToken" `
  "$baseUrl/api/v1/objects/$objectId/download"
```

Repeat the upload with a unique key and repeat each download at least five times. Record HTTP codes and bytes alongside timing; a fast failed request is not a successful result. Use the frontend for multipart runs and record each completed run's total time and retry count.

## Results template

Fill this table with measured values for each run. Use median and p95 from the recorded repetitions; include the raw data or a CSV beside the completed report.

| Date / revision | Topology / replication factor | Operation / object size | Concurrency | Median seconds | p95 seconds | Throughput MiB/s | HTTP errors / retries |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| Not measured | — | — | — | — | — | — | — |

For range cases, record the requested and returned byte count. Calculate throughput as returned or uploaded MiB divided by elapsed seconds. Also record node disk usage, CPU, memory, API `/metrics`, under-replicated chunk count, and node health before and after each batch.

## Interpreting current metrics

The API currently exports process-local counters for total requests, 5xx responses, response bytes, and total request duration in microseconds. These support rates and average duration; there are no latency buckets, route labels, upload-byte counters, or built-in percentile metrics. Counter values reset when the API process restarts. Do not infer p95 latency from the cumulative duration counter; calculate percentiles from client-side samples.

Record actual measurements and environment details before making performance claims or setting capacity expectations. Results from one local Docker host do not predict networked or production storage performance.
