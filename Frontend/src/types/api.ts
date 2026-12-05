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

export interface Passkey {
  id: string
  name: string
  created_at: string
  last_used_at: string | null
}

