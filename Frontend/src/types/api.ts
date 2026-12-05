export interface User {
  id: string
  email: string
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
  created_at: string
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

export interface Passkey {
  id: string
  name: string
  created_at: string
  last_used_at: string | null
}

