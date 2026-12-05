import type { AuthSession, Bucket, Passkey } from '../types/api'
import type { PasskeyCreationOptionsJSON, PasskeyRequestOptionsJSON, SerializedPasskeyCredential } from '../features/auth/webauthn'

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

const apiBaseUrl = import.meta.env.VITE_API_URL ?? ''

async function request<T>(
  path: string,
  options: RequestInit & { token?: string } = {},
): Promise<T> {
  const { token, ...init } = options
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')

  if (init.body) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)

  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}${path}`, { ...init, headers })
  } catch {
    throw new ApiError('Could not reach the API. Make sure the backend is running.', 0)
  }

  const responseText = response.status === 204 ? '' : await response.text()
  let payload: unknown
  if (responseText) {
    try {
      payload = JSON.parse(responseText)
    } catch {
      payload = undefined
    }
  }

  if (!response.ok) {
    const message =
      typeof payload === 'object' && payload !== null && 'error' in payload &&
      typeof payload.error === 'string'
        ? payload.error
        : `Request failed with status ${response.status}`
    throw new ApiError(message, response.status)
  }

  return payload as T
}

export function register(email: string, password: string) {
  return request<AuthSession>('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export function login(email: string, password: string) {
  return request<AuthSession>('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export function beginPasskeyLogin() {
  return request<{ challenge_id: string; options: PasskeyRequestOptionsJSON }>('/api/v1/auth/passkeys/login/options', {
    method: 'POST',
  })
}

export function finishPasskeyLogin(challengeID: string, credential: SerializedPasskeyCredential) {
  return request<AuthSession>(`/api/v1/auth/passkeys/login/${encodeURIComponent(challengeID)}`, {
    method: 'POST',
    body: JSON.stringify(credential),
  })
}

export function getPasskeys(token: string) {
  return request<{ passkeys: Passkey[] }>('/api/v1/auth/passkeys', { token })
}

export function beginPasskeyRegistration(token: string, name: string) {
  return request<{ challenge_id: string; options: PasskeyCreationOptionsJSON }>('/api/v1/auth/passkeys/register/options', {
    method: 'POST',
    token,
    body: JSON.stringify({ name }),
  })
}

export function finishPasskeyRegistration(token: string, challengeID: string, credential: SerializedPasskeyCredential) {
  return request<void>(`/api/v1/auth/passkeys/register/${encodeURIComponent(challengeID)}`, {
    method: 'POST',
    token,
    body: JSON.stringify(credential),
  })
}

export function deletePasskey(token: string, id: string) {
  return request<void>(`/api/v1/auth/passkeys/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
  })
}

export function getBuckets(token: string) {
  return request<{ buckets: Bucket[] }>('/api/v1/buckets', { token })
}

export function createBucket(
  token: string,
  input: { name: string; quota_bytes: number | null },
) {
  return request<Bucket>('/api/v1/buckets', {
    method: 'POST',
    token,
    body: JSON.stringify(input),
  })
}

export function deleteBucket(token: string, id: string) {
  return request<void>(`/api/v1/buckets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
  })
}

export function checkReadiness() {
  return request<{ status: string }>('/api/v1/ready')
}
