# Contributing

Contributions are welcome through GitHub issues and pull requests. Please read the [Code of Conduct](CODE_OF_CONDUCT.md) and [Security Policy](SECURITY.md) before contributing.

## Before you start

- Check for an existing issue before opening a bug report. For a larger change, open an issue first to agree on scope and avoid duplicated work.
- Use the issue forms for bug reports and feature requests. Include enough detail to reproduce a problem, but remove passwords, access tokens, signed URLs, private object names, and other sensitive data from logs.
- For questions about using the API, check the [Developer Integration Guide](docs/DEVELOPER_INTEGRATION_GUIDE.md) and [API Contract](docs/API_CONTRACT.md).

## Local development

The full stack can be started from the repository root with Docker Compose:

```sh
docker compose up --build
```

For backend changes, run these commands from `Backend`:

```sh
go fmt ./...
go test ./...
go build ./cmd/api ./cmd/storage-node
```

For frontend changes, run these commands from `Frontend`:

```sh
npm ci
npm run lint
npm run build
```

Pull requests are checked by the **Backend checks** and **Frontend checks** GitHub Actions jobs. Update the relevant contract, integration, deployment, or operations documentation when behavior changes.

## Implementation guidelines

- Keep changes focused and preserve the existing Backend, Frontend, and docs directory ownership.
- Format Go code with `gofmt`; keep TypeScript strict and use the existing Tailwind and component patterns.
- Add new database changes as a new migration. Do not rewrite migrations that have already been applied or released.
- Keep credentials and signing secrets on trusted servers. Never commit real `.env` files, credentials, private keys, user data, or unredacted logs.
- Preserve authorization, bucket ownership, checksum, size-limit, and origin checks when changing object or transfer behavior.
- Keep the API contract and user-facing guides aligned with endpoint or behavior changes.
- Include or update focused tests for changed behavior. CI runs the existing Go tests and frontend lint/build checks.

## Pull request process

1. Fork the repository and create a branch from `main`.
2. Keep the patch focused. Include the motivation, implementation summary, related issue, and commands you ran in the pull request description.
3. Update tests and documentation when needed. Do not include generated files, secrets, or unrelated formatting changes.
4. Wait for CI and maintainer review. Address review comments in follow-up commits; resolve conversations when they are addressed.
5. A maintainer may ask for changes, merge the pull request, or close it with an explanation. Maintainers may use squash merging to keep the main history readable.

There is no CLA or DCO sign-off requirement. By submitting a contribution, you agree that it is provided under the repository's [MIT License](LICENSE).

## Maintainers

The repository currently belongs to a personal GitHub account, with `@ateeshkumar` as the code owner. External contributors should use forks and pull requests; do not request direct write access to `main`. See the [Open Source Maintainer Guide](docs/OPEN_SOURCE_MAINTAINER_GUIDE.md) for the recommended branch rules and the process for adding an organization team later.
