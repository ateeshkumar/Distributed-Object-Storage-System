# Operations and deployment

This guide describes the supported single-host Docker Compose deployment, its health checks, and data backup practices. The Compose stack is suitable for development, demonstrations, and a carefully managed single-host installation. It is not a multi-region or highly available deployment design.

## Deployment shape

- Build the React frontend with `npm.cmd run build` and serve `Frontend/dist` from an HTTPS static-file server.
- Route the frontend's `/api/*` path through an HTTPS reverse proxy to the API. The proxy must stream request and response bodies, pass the `Authorization`, `Range`, `Content-Range`, `Accept-Ranges`, and `ETag` headers, and allow timeouts and request sizes large enough for configured object and part limits.
- Run one API service instance. The API owns the maintenance loop for replica verification, repair, and garbage collection; there is no cross-instance leader lock for that loop.
- Keep PostgreSQL and storage-node ports private. Compose publishes PostgreSQL and the API on loopback by default. A proxy in the same Compose network can reach `api:8080` directly. If a proxy runs on another host, bind the API only to a private interface and restrict that port with the host firewall.
- Keep the PostgreSQL data volume and every storage-node data volume persistent. Keep each node's `NODE_ID` stable with its data volume, and give each node a unique ID.

The default Compose stack has three storage nodes and `REPLICATION_FACTOR=2`. Keep at least that many healthy, distinct nodes with free space before accepting object writes. For a one-node demonstration, set `REPLICATION_FACTOR=1` as described in [Backend/README.md](../Backend/README.md).

## Configure and start

1. Copy `.env.example` to `.env`. Replace the development PostgreSQL password, `JWT_SECRET`, `INTERNAL_TOKEN`, and `TRANSFER_SIGNING_SECRET` with independent random secrets. The three API secrets must each be at least 32 bytes. Set `PUBLIC_API_BASE_URL` to the externally reachable HTTPS API origin/prefix. Keep `.env` out of source control and restrict access to it on the host.
2. Set `WEBAUTHN_RP_ID` to the frontend hostname and `WEBAUTHN_ORIGIN` to its exact HTTPS origin, including the port if nonstandard. Set `API_HOST_BIND` and `API_PORT` for the private API address that the reverse proxy can reach.
3. Review `MAX_OBJECT_BYTES`, `MAX_PART_BYTES`, `CHUNK_BYTES`, `REPLICATION_FACTOR`, and each node's configured capacity against available disk and network capacity.
4. Validate and start the stack:

   ```powershell
   docker compose config --quiet
   docker compose up --build -d
   docker compose ps
   ```

5. Confirm API liveness and database readiness:

   ```powershell
   curl.exe -fsS http://127.0.0.1:28080/api/v1/health
   curl.exe -fsS http://127.0.0.1:28080/api/v1/ready
   ```

6. Sign in and open **Storage nodes**. Wait for the configured number of nodes to show healthy before testing writes. Readiness checks PostgreSQL; it does not mean that the replication factor is available.

The API applies embedded migrations when it starts. Back up first, then deploy one API instance so migrations and maintenance jobs run in a controlled order. The migrations use checksums and reject changes to already-applied migration files.

## Health and metrics

| Endpoint | Use |
| --- | --- |
| `GET /api/v1/health` | API process liveness |
| `GET /api/v1/ready` | PostgreSQL readiness; `503` when the database is unavailable |
| Authenticated `GET /api/v1/monitoring/health` | Healthy-node count and under-replicated active chunks |
| Authenticated `GET /api/v1/nodes` | Heartbeat status, capacity, replica state counts, and verification backlog |
| `GET /metrics` | Prometheus text-format API counters |

The API metrics currently include request count, 5xx count, response bytes, and cumulative request duration in microseconds. Counters are process-local and reset when the API restarts. The failure counter does not include 4xx responses; response bytes do not count incoming upload bytes. The duration is a sum, not a histogram, so it supports an average calculation but not p95/p99 latency. Storage nodes expose their own chunk operation counters on their internal `/metrics` endpoint; Compose does not publish node ports to the host.

For example, Prometheus can calculate average API request duration over a five-minute window as:

```promql
rate(objectstore_api_http_request_duration_microseconds_total[5m])
/
rate(objectstore_api_http_requests_total[5m])
```

Divide the result by 1,000 to express milliseconds. Use `rate(objectstore_api_http_failures_total[5m])` and `rate(objectstore_api_http_response_bytes_total[5m])` for 5xx and response-throughput rates.

## Storage and recovery

- Check node health, free capacity, failed replicas, and checksum-verification backlog in the **Storage nodes** view. Heartbeats arrive every 10 seconds; a node becomes offline after 30 seconds without a heartbeat.
- The maintenance loop runs every 15 seconds. It schedules stale replica checks, attempts to restore the configured replica count from a verified source, cleans expired multipart sessions, and sweeps old unreferenced chunks.
- Bucket quotas limit logical bytes in each bucket's current available object versions. Replacing a key accounts for its previous current version. Older retained versions and incomplete uploads are not included in that logical quota calculation; active uploads can therefore use physical space before completion is accepted or rejected against quota.
- Keep enough free disk for replica repair and temporary upload staging. A node's configured capacity is a placement limit and should be set conservatively below the disk space available to the service.

## Backups and upgrades

Object metadata and replica manifests are in PostgreSQL; object bytes are in storage-node volumes. A recoverable backup needs both. For a consistent backup, stop or quiesce writes, dump PostgreSQL, snapshot or copy every node data volume, then resume writes. Record the matching backup time and configuration. Test restoration into an isolated stack before relying on the backup.

Do not run `docker compose down -v` on a deployment: it deletes named data volumes. Before upgrading, record the image/source revision and take a coordinated backup. Start the new API image and verify readiness, node health, and under-replication before restoring user traffic. Keep at least one known-good application image available for rollback; database migrations may require a forward fix rather than an image-only rollback.

## Security boundary

The default Compose secrets are development-only. The API and Compose stack do not terminate TLS. Serve the frontend and API through HTTPS, keep database and storage-node ports off the public network, rotate strong secrets deliberately, and do not expose `/metrics` or internal node endpoints to untrusted networks. Buckets default to private; public mode permits anonymous reads, while protected mode requires a random bucket token on `X-Bucket-Token` for listing and direct object reads. Exact CORS origins are an additional browser control and do not replace authentication. Explicit object share URLs are scoped bearer capabilities that work in public or protected mode; anyone holding one can read available versions of its object key until the owner revokes links or changes the bucket mode. Do not post them publicly unless that access is intended. For multi-host or multi-API production deployments, add orchestration, coordinated worker leadership, managed backups, and a tested database/storage recovery design first.
