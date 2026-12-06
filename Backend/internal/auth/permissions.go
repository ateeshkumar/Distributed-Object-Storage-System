package auth

// AppPermission and AppCredentialGrant reserve the Phase 1 authorization
// vocabulary. They do not issue or authorize app credentials; that is a later
// phase. The first credential scope is exactly one bucket with explicit
// actions and no key-prefix or multi-bucket grants.
type AppPermission string

const (
	AppPermissionObjectsList      AppPermission = "objects:list"
	AppPermissionObjectsRead      AppPermission = "objects:read"
	AppPermissionObjectsWrite     AppPermission = "objects:write"
	AppPermissionObjectsDelete    AppPermission = "objects:delete"
	AppPermissionUploadsMultipart AppPermission = "uploads:multipart"
)

type AppCredentialGrant struct {
	BucketID string          `json:"bucket_id"`
	Actions  []AppPermission `json:"actions"`
}
