export interface User {
  id: string
  email: string
}

export interface ApiErrorResponse {
  error: string
}

// Contract vocabulary for a future app credential. No current API route issues
// or enforces these grants; the initial scope is one bucket per credential.
export type AppPermission =
  | 'objects:list'
  | 'objects:read'
  | 'objects:write'
  | 'objects:delete'
  | 'uploads:multipart'

export interface AppCredentialGrant {
  bucket_id: string
  actions: AppPermission[]
}

export interface AuthSession {
  user: User
  access_token: string
  token_type: 'Bearer'
  expires_at: string
}

export interface Bucket {
  id: string
  name: string
  quota_bytes: number | null
  access_mode: 'private' | 'public' | 'protected'
  allowed_origins: string[]
  created_at: string
}

export interface BucketAccessToken {
  token: string
  expires_at: string
}

export interface StoredObject {
  id: string
  key: string
  version: number
  size_bytes: number
  content_type: string
  checksum_sha256: string
  created_at: string
  updated_at: string
}

export interface ObjectPage {
  objects: StoredObject[]
  limit: number
  offset: number
  has_more: boolean
}

export interface ObjectVersionPage {
  versions: StoredObject[]
  limit: number
  offset: number
  has_more: boolean
}

export interface ObjectListOptions {
  limit?: number
  offset?: number
  prefix?: string
}

export type ObjectByteRange =
  | { start: number; end?: number }
  | { suffixLength: number }

export interface BucketObjectReadOptions {
  version?: number
  range?: ObjectByteRange
  bucketToken?: string
  signal?: AbortSignal
}

export interface ObjectShareCreated {
  share_id: string
  share_path: string
}

export interface UploadedPart {
  part_number: number
  size_bytes: number
  checksum_sha256: string
}

export interface MultipartUploadStart {
  upload_id: string
  bucket_id: string
  key: string
  status: 'open'
  expires_at: string
  max_part_bytes: number
}

export interface MultipartUploadStatus {
  upload_id: string
  bucket_id: string
  key: string
  status: 'open' | 'completing' | 'completed' | 'expired'
  expires_at: string
  completed_object_id: string | null
  parts: UploadedPart[]
}

export interface MultipartCompletionPart {
  part_number: number
  checksum_sha256: string
}

export interface Passkey {
  id: string
  name: string
  created_at: string
  last_used_at: string | null
}

export interface StorageNode {
  id: string
  name: string
  url: string
  status: string
  capacity_bytes: number
  used_bytes: number
  replica_count?: number
  failed_replica_count?: number
  verification_due_count?: number
  last_heartbeat: string | null
}

export interface StorageNodesResponse {
  nodes: StorageNode[]
}

export interface MonitoringHealth {
  status: 'ready' | 'degraded'
  database: 'ready' | 'unavailable'
  healthy_nodes: number
  under_replicated_chunks: number
}

