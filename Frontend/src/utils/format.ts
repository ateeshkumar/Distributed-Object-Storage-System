import { ApiError } from '../services/api'

export type ConnectionState = 'checking' | 'ready' | 'offline'

export function isValidBucketName(name: string) {
  return /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name) && !name.includes('..') && !name.includes('.-') && !name.includes('-.')
}

export function formatBytes(bytes: number) {
  if (bytes === 0) return '0 B'
  if (!Number.isFinite(bytes) || bytes < 0) return 'â€”'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const amount = bytes / 1024 ** index
  return `${amount.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units[index]}`
}

export function formatDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'â€”'
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

export function connectionLabel(state: ConnectionState) {
  if (state === 'ready') return 'Connected'
  if (state === 'offline') return 'Connection issue'
  return 'Checking API'
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

export function expireSessionIfNeeded(error: unknown, signOut: () => void) {
  if (error instanceof ApiError && error.status === 401) signOut()
}


