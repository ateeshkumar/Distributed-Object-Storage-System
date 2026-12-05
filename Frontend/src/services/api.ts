import type { AuthSession, Bucket } from '../types/api'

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
