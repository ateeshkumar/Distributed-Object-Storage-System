## Summary

<!-- What changed and why? -->

## Related issue

<!-- Link an issue, or write N/A. -->

## Validation

- [ ] Backend: `go test ./...` and `go build ./cmd/api ./cmd/storage-node` (if applicable)
- [ ] Frontend: `npm run lint` and `npm run build` (if applicable)
- [ ] Documentation and API contract updated (if behavior changed)

## Review checklist

- [ ] The change is focused and does not include unrelated files.
- [ ] No real secrets, credentials, private data, or unredacted logs are included.
- [ ] Database changes use a new migration and preserve existing migration history.
- [ ] Authorization, ownership, integrity, and size limits remain enforced where relevant.
