# Run ObjectStore from Docker images

This guide runs the complete ObjectStore stack from published images. You do not need Go, Node.js, a source checkout, or a local build. Docker Compose downloads and starts the frontend, API, PostgreSQL, and three storage nodes.

## Before the first image pull

The repository workflow at `.github/workflows/publish-containers.yml` builds multi-platform images and publishes them to GitHub Container Registry (GHCR) when `main` or a version tag is pushed. After its first successful run, an administrator must set each of the three GHCR packages to **Public** so Docker can pull them without a GitHub login:

- `distributed-object-storage-system-frontend`
- `distributed-object-storage-system-api`
- `distributed-object-storage-system-storage-node`

GitHub creates personal-account packages as private by default. Once a package is made public, GitHub does not allow it to be made private again. See [GitHub's package visibility instructions](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility#configuring-visibility-of-packages-for-your-personal-account).

Until the workflow has published the images and they are public, anonymous `docker compose pull` will not work. Publishing the packages requires a push to the GitHub repository by its maintainer.

The GitHub repository is currently private. To make the source genuinely open source and let the no-clone commands below download the Compose and environment files anonymously, the repository itself also needs public visibility. Package visibility and repository visibility are separate settings. Change repository visibility in **Settings → General → Danger Zone → Change repository visibility**. If you keep the packages private, sign in with a GitHub personal access token (classic) that has `read:packages` before pulling:

```powershell
docker login ghcr.io --username ateeshkumar
docker pull ghcr.io/ateeshkumar/distributed-object-storage-system-frontend:latest
```

Enter the token at Docker's password prompt; do not put it in a command or commit it to `.env`.

The GitHub repository is currently private. To make the source genuinely open source and let the no-clone commands below download the Compose and environment files anonymously, the repository itself also needs public visibility. Package visibility and repository visibility are separate settings. Change repository visibility in **Settings → General → Danger Zone → Change repository visibility**. If you keep the packages private, sign in with a GitHub personal access token (classic) that has `read:packages` before pulling:

```powershell
docker login ghcr.io --username ateeshkumar
docker pull ghcr.io/ateeshkumar/distributed-object-storage-system-frontend:latest
```

Enter the token at Docker's password prompt; do not put it in a command or commit it to `.env`.

## Start without cloning the repository

Install Docker Engine or Docker Desktop with the Compose plugin. Make an empty directory and download only the Compose file and example environment file.

### Windows PowerShell

```powershell
New-Item -ItemType Directory -Force objectstore | Out-Null
Set-Location objectstore
curl.exe -fsSLo docker-compose.images.yml https://raw.githubusercontent.com/ateeshkumar/Distributed-Object-Storage-System/main/docker-compose.images.yml
curl.exe -fsSLo .env https://raw.githubusercontent.com/ateeshkumar/Distributed-Object-Storage-System/main/.env.docker.example
docker compose -f docker-compose.images.yml pull
docker compose -f docker-compose.images.yml up -d
docker compose -f docker-compose.images.yml ps
```

### Linux or macOS

```sh
mkdir objectstore && cd objectstore
curl -fsSLo docker-compose.images.yml https://raw.githubusercontent.com/ateeshkumar/Distributed-Object-Storage-System/main/docker-compose.images.yml
curl -fsSLo .env https://raw.githubusercontent.com/ateeshkumar/Distributed-Object-Storage-System/main/.env.docker.example
docker compose -f docker-compose.images.yml pull
docker compose -f docker-compose.images.yml up -d
docker compose -f docker-compose.images.yml ps
```

Open `http://localhost:3000`. The API readiness endpoint is `http://localhost:28080/api/v1/ready`. The frontend proxies `/api/*` to the API container, so browser API calls and signed transfers use the same origin.

The example secrets are placeholders intended only for a local run on your own machine. Before exposing the service to a network, replace `POSTGRES_PASSWORD`, `JWT_SECRET`, `INTERNAL_TOKEN`, and `TRANSFER_SIGNING_SECRET` in `.env` with independent random values. `openssl rand -hex 32` creates a suitable value. Keep these secrets backed up; changing signing secrets invalidates existing sessions or signed transfers.

## Configure a public deployment

Terminate TLS at a reverse proxy such as Caddy, Nginx, or a managed ingress. Send the public site hostname to the frontend's port `8080`. The frontend container forwards `/api/` requests to the API over the private Compose network. Keep the API host port bound to loopback unless trusted server-side integrations specifically need direct access. PostgreSQL and storage-node ports are not published to the host.

Update `.env` for the public hostname:

```dotenv
FRONTEND_HOST_BIND=127.0.0.1
FRONTEND_PORT=3000
PUBLIC_API_BASE_URL=https://storage.example.com
WEBAUTHN_RP_ID=storage.example.com
WEBAUTHN_ORIGIN=https://storage.example.com
```

If the TLS proxy is on another machine or container, configure `FRONTEND_HOST_BIND` so that proxy can reach the frontend. Configure the proxy's upstream to the selected host port. Do not set `PUBLIC_API_BASE_URL` to the internal Docker hostname; signed URLs are returned to clients and must use a URL they can reach.

The default `REPLICATION_FACTOR=2` stores each chunk on two of the three storage-node volumes. The node data and PostgreSQL database persist in named Docker volumes. `docker compose down` stops containers without deleting that data. `docker compose down -v` deletes the named volumes and all stored objects and metadata.

## Update images

The default image tag is `latest`, built from the repository's `main` branch. Pull and recreate containers to update:

```sh
docker compose -f docker-compose.images.yml pull
docker compose -f docker-compose.images.yml up -d
```

For repeatable deployments, set `OBJECTSTORE_VERSION` in `.env` to a published release such as `v1.2.0` instead of `latest`. The workflow publishes version tags when the maintainer pushes a Git tag beginning with `v`.

Useful operations:

```sh
docker compose -f docker-compose.images.yml logs -f api
docker compose -f docker-compose.images.yml logs -f storage-node-1
docker compose -f docker-compose.images.yml down
```

Use [OPERATIONS.md](OPERATIONS.md) for TLS, backups, health checks, and production operations. The source-build Compose stack remains available in the root `docker-compose.yml` for contributors who have checked out the repository. The project is released under the [MIT License](../LICENSE).
