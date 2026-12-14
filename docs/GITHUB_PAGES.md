# GitHub Pages frontend deployment

The `Deploy frontend to GitHub Pages` workflow builds the React/Vite console and publishes its static files when frontend code is pushed to `main`. It does not run the Go API, PostgreSQL, or storage nodes. Those services must already be running at a public HTTPS API URL.

## One-time GitHub setup

1. Push this repository to GitHub, including `.github/workflows/deploy-frontend-pages.yml`.
2. Open the repository's **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.
3. In **Settings → Secrets and variables → Actions → Variables**, add `VITE_API_URL` with the public API origin, for example `https://api.example.com`. Use only the origin/prefix, without `/api/v1`; the frontend adds API paths itself. This is a public build-time URL, so do not put secrets in it.
4. Open **Actions → Deploy frontend to GitHub Pages** and run the workflow, or push a frontend change to `main`.

For the current repository, the default project-site URL is `https://ateeshkumar.github.io/Distributed-Object-Storage-System/`. The workflow reads the configured Pages base path, so direct reloads of bucket pages work. If you later connect a custom domain, configure it in **Settings → Pages**; the workflow uses the domain's base path automatically.

GitHub Pages is available for public repositories on GitHub Free. Pages for private repositories requires a supported paid plan. If this repository is still private on GitHub Free, make it public or use a plan that supports private-repository Pages before enabling deployment.

## Configure the API for the Pages site

The API must have a stable HTTPS URL reachable from browsers. On the API host, set the following values before restarting the Go API:

```dotenv
API_ALLOWED_ORIGINS=https://ateeshkumar.github.io
WEBAUTHN_ORIGIN=https://ateeshkumar.github.io
WEBAUTHN_RP_ID=ateeshkumar.github.io
PUBLIC_API_BASE_URL=https://api.example.com
```

`API_ALLOWED_ORIGINS` is a comma-separated list of exact origins, without paths or wildcards. It enables browser calls to owner, authentication, and object-management endpoints. Public/protected bucket reads and signed transfer URLs retain their bucket-level origin policy; add the Pages origin in the bucket's allowed-origin setting when those browser reads or transfers need it. The Pages project path is not part of an origin.

With Docker Compose, set the same values in the host's `.env` file; both `docker-compose.yml` and `docker-compose.images.yml` pass them to the API container. The browser's password/session login works after the API is configured. Passkeys additionally require the WebAuthn origin and relying-party ID above.

## Custom domain

If Pages uses a custom domain such as `console.example.com`, set:

```dotenv
API_ALLOWED_ORIGINS=https://console.example.com
WEBAUTHN_ORIGIN=https://console.example.com
WEBAUTHN_RP_ID=console.example.com
```

The Pages workflow obtains the site's base path from GitHub, so no frontend code change is needed. Keep the API and Pages origins on HTTPS in production. Configure HTTPS and DNS for the custom domain in GitHub Pages settings.

## Scope and limitations

- Pages serves the built HTML, CSS, JavaScript, and other static assets only. It cannot host the API, database, or object bytes.
- `VITE_API_URL` is embedded in public JavaScript. It must contain only the API address, never an API key, app credential, signing secret, or other secret.
- The browser calls the API directly. Configure API CORS as described above and keep long-lived app credentials on trusted backend servers.
- The default Pages project URL contains the repository name as a path segment. The Vite base path and bucket navigation are configured for that layout, and `404.html` supports refreshing a bucket subpage.
