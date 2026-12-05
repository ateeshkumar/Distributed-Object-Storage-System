# ObjectStore frontend

The storage console uses React, TypeScript, Vite, and Tailwind CSS v4. It supports account registration and password or device-passkey login, private bucket listing, bucket creation with an optional quota, and empty-bucket deletion.

## Run locally

Start the backend and PostgreSQL first, following the root `README.md`. Then run:

```powershell
npm.cmd install
npm.cmd run dev
```

Vite proxies `/api/*` requests to `http://localhost:8080`, so local development does not need a separate CORS setup. The frontend stores the short-lived bearer token in `sessionStorage` and clears it when you sign out. After signing in, use **Passkeys** to add or remove a device passkey. Browsers require HTTPS for passkeys except on `localhost`; the local Vite origin is `http://localhost:5173`.

## Build and lint

```powershell
npm.cmd run build
npm.cmd run lint
```

## Source layout

```text
src/
├── app/              App shell and session routing
├── assets/           Frontend images and starter assets
├── components/
│   ├── ui/           Shared controls and icons
│   ├── layout/       Brand and layout elements
│   └── storage/      Bucket display components
├── features/
│   ├── auth/         Registration, password/passkey sign-in, and passkey settings
│   ├── objects/      Planned
│   ├── multipart/    Planned
│   └── replication/  Planned
├── pages/
│   ├── Buckets/      Bucket workspace
│   ├── Dashboard/    Planned
│   ├── Explorer/     Planned
│   ├── Uploads/      Planned
│   ├── Nodes/        Planned
│   └── Monitoring/  Planned
├── hooks/            Reserved for shared React hooks
├── services/         Backend API client
├── store/            Reserved for shared client state
├── types/            API and domain types
└── utils/            Formatting and validation helpers
```

Planned folders contain `.gitkeep` markers until their features are implemented. The current console implements authentication and bucket management; object uploads, multipart uploads, replication, dashboard, explorer, storage-node, and monitoring screens are not implemented yet.
