package auth

// AppPermission and AppCredentialGrant define the authorization vocabulary
// enforced by trusted-backend app credentials. Each grant is limited to one
// bucket and explicit actions, with no key-prefix or multi-bucket scope.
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
