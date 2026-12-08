import type {
  ApiErrorResponse,
  AppCredentialAuditPage,
  AppCredentialPage,
  AppCredentialSecret,
  AppPermission,
  AuthSession,
  Bucket,
  BucketAccessToken,
  BucketObjectReadOptions,
  MonitoringHealth,
  MultipartCompletionPart,
  MultipartUploadStart,
  MultipartUploadStatus,
  ObjectByteRange,
  ObjectListOptions,
  ObjectPage,
  ObjectShareCreated,
  ObjectVersionPage,
  Passkey,
  StorageNodesResponse,
  StoredObject,
  SignedTransferURL,
  UploadedPart,
} from './types'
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
  options: RequestInit & { token?: string; bucketToken?: string } = {},
): Promise<T> {
  const { token, bucketToken, ...init } = options
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')

  if (init.body) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (bucketToken) headers.set('X-Bucket-Token', bucketToken)

  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}${path}`, { ...init, headers })
  } catch (error) {
    if (init.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw new DOMException('Upload paused', 'AbortError')
    }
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
    throw new ApiError(readErrorMessage(payload, response.status), response.status)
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

export function getAppCredentials(token: string, bucketID: string, options: ObjectListOptions = {}) {
  const query = new URLSearchParams()
  if (options.limit !== undefined) query.set('limit', String(options.limit))
  if (options.offset !== undefined) query.set('offset', String(options.offset))
  const queryString = query.toString()
  const suffix = queryString ? `?${queryString}` : ''
  return request<AppCredentialPage>(`/api/v1/buckets/${encodeURIComponent(bucketID)}/app-credentials${suffix}`, { token })
}

export function createAppCredential(
  token: string,
  bucketID: string,
  input: { name: string; actions: AppPermission[]; expires_in_days: number },
) {
  return request<AppCredentialSecret>(`/api/v1/buckets/${encodeURIComponent(bucketID)}/app-credentials`, {
    method: 'POST',
    token,
    body: JSON.stringify(input),
  })
}

export function rotateAppCredential(token: string, bucketID: string, credentialID: string) {
  return request<AppCredentialSecret>(
    `/api/v1/buckets/${encodeURIComponent(bucketID)}/app-credentials/${encodeURIComponent(credentialID)}/rotate`,
    { method: 'POST', token },
  )
}

export function revokeAppCredential(token: string, bucketID: string, credentialID: string) {
  return request<void>(
    `/api/v1/buckets/${encodeURIComponent(bucketID)}/app-credentials/${encodeURIComponent(credentialID)}`,
    { method: 'DELETE', token },
  )
}

export function getAppCredentialEvents(token: string, bucketID: string, options: ObjectListOptions = {}) {
  const query = new URLSearchParams()
  if (options.limit !== undefined) query.set('limit', String(options.limit))
  if (options.offset !== undefined) query.set('offset', String(options.offset))
  const queryString = query.toString()
  const suffix = queryString ? `?${queryString}` : ''
  return request<AppCredentialAuditPage>(
    `/api/v1/buckets/${encodeURIComponent(bucketID)}/app-credential-events${suffix}`,
    { token },
  )
}

export function createSignedTransferURL(
  token: string,
  bucketID: string,
  operation: 'download' | 'upload',
  input: { key: string; version?: number; expires_in_seconds?: number; size_bytes?: number; content_type?: string; checksum_sha256?: string },
) {
  return request<SignedTransferURL>(`/api/v1/buckets/${encodeURIComponent(bucketID)}/transfer-urls/${operation}`, {
    method: 'POST',
    token,
    body: JSON.stringify(input),
  })
}

export function getStorageNodes(token: string) {
  return request<StorageNodesResponse>('/api/v1/nodes', { token })
}

export function getMonitoringHealth(token: string) {
  return request<MonitoringHealth>('/api/v1/monitoring/health', { token })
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

export function updateBucketAccess(token: string, bucketID: string, input: { access_mode: Bucket['access_mode']; allowed_origins: string[] }) {
  return request<Bucket>(`/api/v1/buckets/${encodeURIComponent(bucketID)}/access`, {
    method: 'PUT',
    token,
    body: JSON.stringify(input),
  })
}

export function createBucketAccessToken(token: string, bucketID: string) {
  return request<BucketAccessToken>(`/api/v1/buckets/${encodeURIComponent(bucketID)}/access-tokens`, { method: 'POST', token })
}

export function revokeBucketAccessTokens(token: string, bucketID: string) {
  return request<{ revoked: number }>(`/api/v1/buckets/${encodeURIComponent(bucketID)}/access-tokens`, { method: 'DELETE', token })
}

export function deleteBucket(token: string, id: string) {
  return request<void>(`/api/v1/buckets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
  })
}

export function getObjects(token: string, bucketID: string, options: { limit: number; offset: number; prefix?: string }) {
  const query = new URLSearchParams({ limit: String(options.limit), offset: String(options.offset) })
  if (options.prefix) query.set('prefix', options.prefix)
  return request<ObjectPage>(`/api/v1/buckets/${encodeURIComponent(bucketID)}/objects?${query}`, { token })
}

export function getObjectVersions(token: string, bucketID: string, key: string, options: { limit: number; offset: number }) {
  const query = new URLSearchParams({ key, limit: String(options.limit), offset: String(options.offset) })
  return request<ObjectVersionPage>(`/api/v1/buckets/${encodeURIComponent(bucketID)}/objects/versions?${query}`, { token })
}

/** List latest objects through the public/protected bucket-read contract. */
export function getAccessibleObjects(bucketID: string, options: ObjectListOptions = {}, bucketToken?: string) {
  const query = new URLSearchParams()
  if (options.prefix !== undefined) query.set('prefix', options.prefix)
  if (options.limit !== undefined) query.set('limit', String(options.limit))
  if (options.offset !== undefined) query.set('offset', String(options.offset))
  const queryString = query.toString()
  const suffix = queryString ? `?${queryString}` : ''
  return request<ObjectPage>(`/api/v1/access/buckets/${encodeURIComponent(bucketID)}/objects${suffix}`, { bucketToken })
}

/** Read the latest or a selected key version from a public/protected bucket. */
export function getAccessibleObjectResponse(
  bucketID: string,
  key: string,
  options: BucketObjectReadOptions = {},
) {
  const query = new URLSearchParams({ key })
  if (options.version !== undefined) query.set('v', String(options.version))
  return getObjectResponse(
    `/api/v1/access/buckets/${encodeURIComponent(bucketID)}/objects?${query}`,
    { bucketToken: options.bucketToken, range: options.range, signal: options.signal },
  )
}

/** Read the latest or a selected key version through a key-scoped share link. */
export function getSharedObjectResponse(
  shareToken: string,
  options: Omit<BucketObjectReadOptions, 'bucketToken'> = {},
) {
  const query = new URLSearchParams()
  if (options.version !== undefined) query.set('v', String(options.version))
  const queryString = query.toString()
  const suffix = queryString ? `?${queryString}` : ''
  return getObjectResponse(`/api/v1/shared/${encodeURIComponent(shareToken)}${suffix}`, {
    range: options.range,
    signal: options.signal,
  })
}

export function createObjectShare(token: string, objectID: string) {
  return request<ObjectShareCreated>(`/api/v1/objects/${encodeURIComponent(objectID)}/shares`, { token, method: 'POST' })
}

export function revokeObjectShares(token: string, objectID: string) {
  return request<{ revoked: number }>(`/api/v1/objects/${encodeURIComponent(objectID)}/shares`, { token, method: 'DELETE' })
}

export function buildObjectShareUrl(sharePath: string, version?: number) {
  const base = apiBaseUrl.replace(/\/$/, '')
  const url = new URL(`${base}${sharePath}`, window.location.origin)
  if (version !== undefined) url.searchParams.set('v', String(version))
  return url.toString()
}

export function getObjectMetadata(token: string, objectID: string) {
  return request<StoredObject>(`/api/v1/objects/${encodeURIComponent(objectID)}`, { token })
}

/** Read an owner-selected object version as a streaming HTTP response. */
export function getObjectDownloadResponse(
  token: string,
  objectID: string,
  options: { range?: ObjectByteRange; signal?: AbortSignal } = {},
) {
  return getObjectResponse(`/api/v1/objects/${encodeURIComponent(objectID)}/download`, {
    token,
    range: options.range,
    signal: options.signal,
  })
}

async function getObjectResponse(
  path: string,
  options: { token?: string; bucketToken?: string; range?: ObjectByteRange; signal?: AbortSignal } = {},
) {
  const headers = new Headers({ Accept: 'application/octet-stream' })
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
  if (options.bucketToken) headers.set('X-Bucket-Token', options.bucketToken)
  if (options.range) headers.set('Range', toRangeHeader(options.range))

  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}${path}`, { headers, signal: options.signal })
  } catch (error) {
    if (options.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw new DOMException('Request cancelled', 'AbortError')
    }
    throw new ApiError('Could not reach the API. Make sure the backend is running.', 0)
  }

  if (!response.ok) await throwResponseError(response)
  return response
}

function toRangeHeader(range: ObjectByteRange) {
  if ('suffixLength' in range) {
    if (!Number.isSafeInteger(range.suffixLength) || range.suffixLength <= 0) {
      throw new ApiError('A suffix range must be a positive safe integer.', 400)
    }
    return `bytes=-${range.suffixLength}`
  }
  if (!Number.isSafeInteger(range.start) || range.start < 0) {
    throw new ApiError('A range start must be a non-negative safe integer.', 400)
  }
  if (range.end !== undefined && (!Number.isSafeInteger(range.end) || range.end < range.start)) {
    throw new ApiError('A range end must be a safe integer greater than or equal to its start.', 400)
  }
  return `bytes=${range.start}-${range.end ?? ''}`
}

export async function uploadObject(token: string, bucketID: string, key: string, file: File, signal?: AbortSignal) {
  const signed = await createSignedTransferURL(token, bucketID, 'upload', {
    key,
    size_bytes: file.size,
    content_type: file.type || 'application/octet-stream',
  })
  const headers = new Headers({ Accept: 'application/json', ...signed.headers })
  const response = await fetch(signed.url, { method: signed.method, headers, body: file, signal }).catch((error: unknown) => {
    if (signal?.aborted) throw new DOMException('Upload paused', 'AbortError')
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError('Could not reach the API. Make sure the backend is running.', 0)
  })

  if (!response.ok) await throwResponseError(response)
  return response.json() as Promise<StoredObject>
}

export function deleteObject(token: string, objectID: string) {
  return request<void>(`/api/v1/objects/${encodeURIComponent(objectID)}`, {
    method: 'DELETE',
    token,
  })
}

export function initiateMultipartUpload(token: string, input: { bucket_id: string; key: string; content_type: string }, signal?: AbortSignal) {
  return request<MultipartUploadStart>('/api/v1/uploads', {
    method: 'POST',
    token,
    signal,
    body: JSON.stringify(input),
  })
}

export function getMultipartUpload(token: string, uploadID: string, signal?: AbortSignal) {
  return request<MultipartUploadStatus>(`/api/v1/uploads/${encodeURIComponent(uploadID)}`, { token, signal })
}

export async function uploadMultipartPart(token: string, uploadID: string, partNumber: number, body: Blob, signal?: AbortSignal) {
  const response = await fetch(`${apiBaseUrl}/api/v1/uploads/${encodeURIComponent(uploadID)}/parts/${partNumber}`, {
    method: 'PUT',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/octet-stream',
      Authorization: `Bearer ${token}`,
    },
    body,
    signal,
  }).catch((error: unknown) => {
    if (signal?.aborted) throw new DOMException('Upload paused', 'AbortError')
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError('Could not reach the API. Make sure the backend is running.', 0)
  })

  if (!response.ok) await throwResponseError(response)
  return response.json() as Promise<UploadedPart>
}

export function completeMultipartUpload(token: string, uploadID: string, parts: MultipartCompletionPart[], signal?: AbortSignal) {
  return request<StoredObject>(`/api/v1/uploads/${encodeURIComponent(uploadID)}/complete`, {
    method: 'POST',
    token,
    signal,
    body: JSON.stringify({ parts }),
  })
}

export function abortMultipartUpload(token: string, uploadID: string) {
  return request<void>(`/api/v1/uploads/${encodeURIComponent(uploadID)}`, {
    method: 'DELETE',
    token,
  })
}

interface DownloadProgress {
  loaded: number
  total: number | null
}

interface DownloadResult {
  checksum: string | null
  size: number
  streamedToDisk: boolean
}

interface WritableDownload {
  write(chunk: Uint8Array): Promise<void>
  close(): Promise<void>
  abort?(): Promise<void>
}

interface SaveFileHandle {
  createWritable(): Promise<WritableDownload>
}

interface SaveFilePickerWindow extends Window {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<SaveFileHandle>
}

export async function downloadObject(
  token: string,
  bucketID: string,
  key: string,
  version: number,
  filename: string,
  onProgress: (progress: DownloadProgress) => void,
  options: { range?: ObjectByteRange; signal?: AbortSignal } = {},
): Promise<DownloadResult> {
  const picker = (window as SaveFilePickerWindow).showSaveFilePicker
  // Start the save dialog while the click still has browser user activation.
  const saveHandle = picker?.({ suggestedName: filename }).then(
    (handle) => ({ handle }),
    (error: unknown) => ({ error }),
  )
  const signed = await createSignedTransferURL(token, bucketID, 'download', { key, version })
  const headers = new Headers({ Accept: 'application/octet-stream' })
  if (options.range) headers.set('Range', toRangeHeader(options.range))
  const response = await fetch(signed.url, { method: signed.method, headers, signal: options.signal }).catch((error: unknown) => {
    if (options.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw new DOMException('Request cancelled', 'AbortError')
    throw new ApiError('Could not reach the API. Make sure the backend is running.', 0)
  })
  if (!response.ok) await throwResponseError(response)

  const contentLength = response.headers.get('Content-Length')
  const totalHeader = contentLength === null ? Number.NaN : Number(contentLength)
  const total = Number.isFinite(totalHeader) && totalHeader >= 0 ? totalHeader : null
  const checksum = response.headers.get('X-Checksum-SHA256')
  const reader = response.body?.getReader()

  if (saveHandle && reader) {
    const selection = await saveHandle
    if (!('handle' in selection)) {
      await reader.cancel().catch(() => undefined)
      throw selection.error
    }
    const handle = selection.handle
    let writable: WritableDownload | undefined
    let loaded = 0
    try {
      writable = await handle.createWritable()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        await writable.write(value)
        loaded += value.byteLength
        onProgress({ loaded, total })
      }
      await writable.close()
      return { checksum, size: loaded, streamedToDisk: true }
    } catch (error) {
      await reader.cancel().catch(() => undefined)
      if (writable?.abort) await writable.abort().catch(() => undefined)
      throw error
    }
  }

  const chunks: Uint8Array[] = []
  let loaded = 0
  if (reader) {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      loaded += value.byteLength
      onProgress({ loaded, total })
    }
  } else {
    const value = new Uint8Array(await response.arrayBuffer())
    chunks.push(value)
    loaded = value.byteLength
    onProgress({ loaded, total })
  }

  const blobParts = chunks.map((chunk) => new Uint8Array(chunk).buffer as ArrayBuffer)
  const blob = new Blob(blobParts, { type: response.headers.get('Content-Type') || 'application/octet-stream' })
  const objectURL = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectURL
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(objectURL), 1000)
  return { checksum, size: loaded, streamedToDisk: false }
}

async function throwResponseError(response: Response): Promise<never> {
  const responseText = await response.text()
  let payload: unknown
  if (responseText) {
    try {
      payload = JSON.parse(responseText)
    } catch {
      payload = undefined
    }
  }
  throw new ApiError(readErrorMessage(payload, response.status), response.status)
}

function readErrorMessage(payload: unknown, status: number) {
  return isApiErrorResponse(payload)
    ? payload.error
    : `Request failed with status ${status}`
}

function isApiErrorResponse(payload: unknown): payload is ApiErrorResponse {
  return typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string'
}

export function checkReadiness() {
  return request<{ status: string }>('/api/v1/ready')
}
