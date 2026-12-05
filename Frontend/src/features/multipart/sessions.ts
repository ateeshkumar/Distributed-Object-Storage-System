export interface SavedMultipartUpload {
  upload_id: string
  bucket_id: string
  key: string
  file_name: string
  file_size: number
  file_last_modified: number
  part_size: number
  expires_at: string
}

export function multipartStorageKey(userID: string, bucketID: string) {
  return `objectstore.multipart.${userID}.${bucketID}`
}

export function readMultipartSessions(storageKey: string): SavedMultipartUpload[] {
  try {
    const stored = localStorage.getItem(storageKey)
    if (!stored) return []
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isSavedUpload)
  } catch {
    return []
  }
}

export function writeMultipartSessions(storageKey: string, sessions: SavedMultipartUpload[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(sessions))
  } catch {
    // The server remains the source of truth; this only affects resume discovery in this browser.
  }
}

export function upsertMultipartSession(sessions: SavedMultipartUpload[], next: SavedMultipartUpload) {
  return [next, ...sessions.filter((session) => session.upload_id !== next.upload_id)]
}

export function removeMultipartSession(sessions: SavedMultipartUpload[], uploadID: string) {
  return sessions.filter((session) => session.upload_id !== uploadID)
}

function isSavedUpload(value: unknown): value is SavedMultipartUpload {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<SavedMultipartUpload>
  return typeof item.upload_id === 'string' &&
    typeof item.bucket_id === 'string' &&
    typeof item.key === 'string' &&
    typeof item.file_name === 'string' &&
    typeof item.file_size === 'number' && Number.isFinite(item.file_size) && item.file_size > 0 &&
    typeof item.file_last_modified === 'number' && Number.isFinite(item.file_last_modified) &&
    typeof item.part_size === 'number' && Number.isFinite(item.part_size) && item.part_size > 0 &&
    typeof item.expires_at === 'string'
}
