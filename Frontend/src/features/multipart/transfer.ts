import { ApiError, completeMultipartUpload, getMultipartUpload, initiateMultipartUpload, uploadMultipartPart } from '../../services/api'
import type { MultipartCompletionPart, StoredObject } from '../../types/api'
import type { SavedMultipartUpload } from './sessions'

const recommendedPartSize = 16 * 1024 * 1024
const maxPartCount = 10_000
const maxAttempts = 3

export interface MultipartProgress {
  completedBytes: number
  totalBytes: number
  currentPart: number
  totalParts: number
  attempt: number
  phase: 'checking' | 'uploading' | 'retrying' | 'completing'
}

interface TransferOptions {
  token: string
  bucketID: string
  key: string
  file: File
  existingSession?: SavedMultipartUpload
  signal: AbortSignal
  onSession: (session: SavedMultipartUpload) => void
  onProgress: (progress: MultipartProgress) => void
}

export async function transferMultipartFile(options: TransferOptions): Promise<StoredObject> {
  const { token, bucketID, key, file, signal, onSession, onProgress } = options
  throwIfAborted(signal)

  let saved = options.existingSession
  if (saved && (
    saved.bucket_id !== bucketID || saved.key !== key ||
    saved.file_name !== file.name || saved.file_size !== file.size ||
    saved.file_last_modified !== file.lastModified
  )) {
    throw new Error('Choose the same file that started this multipart upload to resume it.')
  }

  if (file.size === 0) throw new Error('Empty files use the regular streaming upload path.')

  if (!saved) {
    const started = await initiateMultipartUpload(token, {
      bucket_id: bucketID,
      key,
      content_type: file.type || 'application/octet-stream',
    }, signal)
    const partSize = Math.max(1, Math.min(started.max_part_bytes, recommendedPartSize))
    saved = {
      upload_id: started.upload_id,
      bucket_id: bucketID,
      key,
      file_name: file.name,
      file_size: file.size,
      file_last_modified: file.lastModified,
      part_size: partSize,
      expires_at: started.expires_at,
    }
    onSession(saved)
  }

  throwIfAborted(signal)
  const status = await getMultipartUpload(token, saved.upload_id, signal)
  if (status.status === 'completed') {
    onProgress({ completedBytes: file.size, totalBytes: file.size, currentPart: 0, totalParts: 0, attempt: 1, phase: 'completing' })
    return completeMultipartUpload(token, saved.upload_id, [], signal)
  }
  if (status.status !== 'open') throw new Error(`This upload is ${status.status}. Start a new upload or remove this saved session.`)
  if (Date.parse(status.expires_at) <= Date.now()) throw new Error('This upload session expired. Abort it and start a new upload.')
  if (status.bucket_id !== bucketID || status.key !== key) throw new Error('The saved upload no longer matches this bucket and object key.')

  const totalParts = Math.ceil(file.size / saved.part_size)
  if (totalParts < 1 || totalParts > maxPartCount) throw new Error(`This file needs ${totalParts.toLocaleString()} parts; the limit is ${maxPartCount.toLocaleString()}.`)
  const uploadedByNumber = new Map(status.parts.map((part) => [part.part_number, part]))
  const completionParts: MultipartCompletionPart[] = []
  let completedBytes = 0

  for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
    throwIfAborted(signal)
    const start = (partNumber - 1) * saved.part_size
    const partBody = file.slice(start, Math.min(file.size, start + saved.part_size))
    const checksum = await checksumSHA256(partBody)
    throwIfAborted(signal)
    const existing = uploadedByNumber.get(partNumber)

    if (existing && existing.size_bytes === partBody.size && sameChecksum(existing.checksum_sha256, checksum)) {
      completionParts.push({ part_number: partNumber, checksum_sha256: checksum })
      completedBytes += partBody.size
      onProgress({ completedBytes, totalBytes: file.size, currentPart: partNumber, totalParts, attempt: 1, phase: 'checking' })
      continue
    }

    let uploaded = false
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      throwIfAborted(signal)
      onProgress({ completedBytes, totalBytes: file.size, currentPart: partNumber, totalParts, attempt, phase: attempt === 1 ? 'uploading' : 'retrying' })
      try {
        const result = await uploadMultipartPart(token, saved.upload_id, partNumber, partBody, signal)
        if (result.part_number !== partNumber || result.size_bytes !== partBody.size || !sameChecksum(result.checksum_sha256, checksum)) {
          throw new ApiError('The server returned a different checksum for this part.', 422)
        }
        completionParts.push({ part_number: partNumber, checksum_sha256: checksum })
        completedBytes += partBody.size
        uploaded = true
        onProgress({ completedBytes, totalBytes: file.size, currentPart: partNumber, totalParts, attempt, phase: 'uploading' })
        break
      } catch (error) {
        if (isAbortError(error) || !isRetryable(error) || attempt === maxAttempts) throw error
        await waitBeforeRetry(attempt, signal)
      }
    }
    if (!uploaded) throw new Error(`Part ${partNumber} could not be uploaded.`)
  }

  throwIfAborted(signal)
  onProgress({ completedBytes: file.size, totalBytes: file.size, currentPart: totalParts, totalParts, attempt: 1, phase: 'completing' })
  return completeMultipartUpload(token, saved.upload_id, completionParts, signal)
}

async function checksumSHA256(blob: Blob): Promise<string> {
  const bytes = await blob.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
}

function sameChecksum(left: string, right: string) {
  return left.trim().toLowerCase() === right.toLowerCase()
}

function isRetryable(error: unknown) {
  if (!(error instanceof ApiError)) return false
  return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500
}

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Upload paused', 'AbortError')
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError'
}

function waitBeforeRetry(attempt: number, signal: AbortSignal) {
  const delay = 400 * 2 ** (attempt - 1)
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Upload paused', 'AbortError'))
      return
    }
    const timeout = window.setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, delay)
    function abort() {
      window.clearTimeout(timeout)
      reject(new DOMException('Upload paused', 'AbortError'))
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}
