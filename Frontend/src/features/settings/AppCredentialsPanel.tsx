import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, createAppCredential, getAppCredentialEvents, getAppCredentials, revokeAppCredential, rotateAppCredential } from '../../api/client'
import type { AppCredential, AppCredentialAuditEvent, AppCredentialSecret, AppPermission, Bucket } from '../../api/types'
import { Icon } from '../../components/ui/Icon'
import { errorMessage } from '../../utils/format'

const availableActions: { value: AppPermission; label: string; help: string }[] = [
  { value: 'objects:list', label: 'List objects', help: 'List keys and version history' },
  { value: 'objects:read', label: 'Read objects', help: 'Read metadata and object bytes' },
  { value: 'objects:write', label: 'Upload objects', help: 'Create keys and new versions' },
  { value: 'objects:delete', label: 'Delete objects', help: 'Delete object versions' },
  { value: 'uploads:multipart', label: 'Multipart uploads', help: 'Manage resumable upload sessions' },
]

interface AppCredentialsPanelProps {
  token: string
  bucket: Bucket
  onSignOut: () => void
}

export function AppCredentialsPanel({ token, bucket, onSignOut }: AppCredentialsPanelProps) {
  const [credentials, setCredentials] = useState<AppCredential[]>([])
  const [maxActive, setMaxActive] = useState(10)
  const [activeCount, setActiveCount] = useState(0)
  const [events, setEvents] = useState<AppCredentialAuditEvent[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [busyID, setBusyID] = useState('')
  const [name, setName] = useState('')
  const [expiresInDays, setExpiresInDays] = useState('90')
  const [actions, setActions] = useState<AppPermission[]>([])
  const [revealed, setRevealed] = useState<AppCredentialSecret | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const refresh = useCallback(async () => {
    setIsLoading(true)
    try {
      const [credentialPage, auditPage] = await Promise.all([
        getAppCredentials(token, bucket.id, { limit: 100, offset: 0 }),
        getAppCredentialEvents(token, bucket.id, { limit: 10 }),
      ])
      setCredentials(credentialPage.credentials)
      setMaxActive(credentialPage.max_active_per_bucket)
      setActiveCount(credentialPage.active_count)
      setHasMore(credentialPage.has_more)
      setEvents(auditPage.events)
    } catch (loadError) {
      if (loadError instanceof ApiError && loadError.status === 401) onSignOut()
      else setError(errorMessage(loadError))
    } finally {
      setIsLoading(false)
    }
  }, [bucket.id, onSignOut, token])

  async function loadMore() {
    setIsLoadingMore(true)
    setError('')
    try {
      const page = await getAppCredentials(token, bucket.id, { limit: 100, offset: credentials.length })
      setCredentials((current) => [...current, ...page.credentials])
      setHasMore(page.has_more)
    } catch (loadError) {
      if (loadError instanceof ApiError && loadError.status === 401) onSignOut()
      else setError(errorMessage(loadError))
    } finally {
      setIsLoadingMore(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [refresh])

  function toggleAction(action: AppPermission) {
    setActions((current) => current.includes(action)
      ? current.filter((value) => value !== action)
      : [...current, action])
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsedDays = Number(expiresInDays)
    if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 365) {
      setError('Choose an expiry between 1 and 365 days.')
      return
    }
    if (actions.length === 0) {
      setError('Select at least one permission.')
      return
    }
    setIsCreating(true)
    setError('')
    setNotice('')
    try {
      const result = await createAppCredential(token, bucket.id, {
        name: name.trim(),
        actions,
        expires_in_days: parsedDays,
      })
      setRevealed(result)
      setCopied(false)
      setName('')
      setActions([])
      setNotice('Credential created. Copy the secret now; it will not be shown again.')
      await refresh()
    } catch (createError) {
      if (createError instanceof ApiError && createError.status === 401) onSignOut()
      else setError(errorMessage(createError))
    } finally {
      setIsCreating(false)
    }
  }

  async function rotate(credential: AppCredential) {
    setBusyID(credential.id)
    setError('')
    setNotice('')
    try {
      const result = await rotateAppCredential(token, bucket.id, credential.id)
      setRevealed(result)
      setCopied(false)
      setNotice('Secret rotated. Copy the new value now; the old value no longer works.')
      await refresh()
    } catch (rotateError) {
      if (rotateError instanceof ApiError && rotateError.status === 401) onSignOut()
      else setError(errorMessage(rotateError))
    } finally {
      setBusyID('')
    }
  }

  async function revoke(credential: AppCredential) {
    if (!window.confirm(`Revoke the “${credential.name}” credential? Requests using it will stop working.`)) return
    setBusyID(credential.id)
    setError('')
    setNotice('')
    try {
      await revokeAppCredential(token, bucket.id, credential.id)
      setNotice(`“${credential.name}” was revoked.`)
      if (revealed?.credential.id === credential.id) setRevealed(null)
      await refresh()
    } catch (revokeError) {
      if (revokeError instanceof ApiError && revokeError.status === 401) onSignOut()
      else setError(errorMessage(revokeError))
    } finally {
      setBusyID('')
    }
  }

  async function copySecret() {
    if (!revealed) return
    try {
      await navigator.clipboard.writeText(revealed.secret)
      setCopied(true)
    } catch {
      setError('Clipboard access is unavailable. Select and copy the secret from the field.')
    }
  }

  return (
    <section className="rounded-2xl border border-[#e2eae4] bg-white p-5 shadow-[0_8px_28px_rgba(26,53,42,0.025)] sm:p-6">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#e7f3ec] text-[#167b62]"><Icon name="shield" className="size-4" /></div>
        <div>
          <h3 className="text-sm font-semibold text-[#304b3d]">Application credentials</h3>
          <p className="mt-1 text-[11px] leading-5 text-[#87958d]">Create one-bucket credentials for trusted backend services. Never put these secrets in browser code.</p>
        </div>
      </div>

      <form onSubmit={create} className="mt-4 space-y-3 rounded-xl border border-[#e7eee9] bg-[#fbfdfb] p-3.5">
        <div className="grid grid-cols-[1fr_100px] gap-2">
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-semibold text-[#52665b]">Credential name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required placeholder="Production API" className="h-9 w-full rounded-lg border border-[#dfe7e1] bg-white px-2.5 text-xs text-[#20362b] outline-none focus:border-[#69a68c]" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-semibold text-[#52665b]">Expires in days</span>
            <input type="number" min="1" max="365" value={expiresInDays} onChange={(event) => setExpiresInDays(event.target.value)} required className="h-9 w-full rounded-lg border border-[#dfe7e1] bg-white px-2.5 text-xs text-[#20362b] outline-none focus:border-[#69a68c]" />
          </label>
        </div>

        <fieldset>
          <legend className="mb-1.5 text-[11px] font-semibold text-[#52665b]">Permissions</legend>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {availableActions.map((action) => (
              <label key={action.value} className="flex cursor-pointer items-start gap-2 rounded-lg border border-[#e7eee9] bg-white px-2.5 py-2">
                <input type="checkbox" checked={actions.includes(action.value)} onChange={() => toggleAction(action.value)} className="mt-0.5 accent-[#167b62]" />
                <span><span className="block text-[11px] font-medium text-[#40574a]">{action.label}</span><span className="mt-0.5 block text-[10px] text-[#92a097]">{action.help}</span></span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex items-center justify-between gap-3">
          <span className="text-[10px] text-[#8a9891]">{activeCount} of {maxActive} active credentials.</span>
          <button type="submit" disabled={isCreating || activeCount >= maxActive || !name.trim() || actions.length === 0} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#167b62] px-3 text-[11px] font-semibold text-white hover:bg-[#116b55] disabled:opacity-50">
            {isCreating && <span className="size-3 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
            Create credential
          </button>
        </div>
      </form>

      {revealed && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-amber-900">Secret shown once</p>
            <button type="button" onClick={() => void copySecret()} className="inline-flex h-7 items-center gap-1 rounded-lg bg-white px-2 text-[10px] font-semibold text-amber-900"><Icon name={copied ? 'check' : 'copy'} className="size-3" />{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <input aria-label="One-time application credential secret" autoComplete="off" readOnly value={revealed.secret} onFocus={(event) => event.currentTarget.select()} className="mt-2 h-9 w-full rounded-lg border border-amber-200 bg-white px-2.5 font-mono text-[10px] text-[#40574a]" />
          <p className="mt-2 text-[10px] leading-4 text-amber-900">Send as <code>Authorization: Bearer &lt;secret&gt;</code> from your trusted backend. Store it in that service's secret manager.</p>
        </div>
      )}

      <div className="mt-4">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold text-[#52665b]">Credentials</h4>
          <span className="text-[10px] text-[#92a097]">Limited to {bucket.name}</span>
        </div>
        {isLoading ? <p className="mt-2 text-[11px] text-[#87958d]">Loading credentials…</p> : credentials.length === 0 ? (
          <p className="mt-2 rounded-lg bg-[#f6f8f6] px-3 py-2.5 text-[11px] text-[#87958d]">No application credentials for this bucket.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {credentials.map((credential) => <CredentialRow key={credential.id} credential={credential} busy={busyID === credential.id} onRotate={() => void rotate(credential)} onRevoke={() => void revoke(credential)} />)}
          </ul>
        )}
        {hasMore && <button type="button" onClick={() => void loadMore()} disabled={isLoadingMore} className="mt-2 h-8 rounded-lg px-2 text-[10px] font-semibold text-[#167b62] hover:bg-[#edf7f0] disabled:opacity-50">{isLoadingMore ? 'Loading…' : 'Load older credentials'}</button>}
      </div>

      <div className="mt-4">
        <h4 className="text-xs font-semibold text-[#52665b]">Recent audit events</h4>
        {events.length === 0 ? <p className="mt-2 text-[10px] text-[#92a097]">Credential creation, rotation, and revocation events will appear here.</p> : (
          <ul className="mt-2 divide-y divide-[#edf1ee] rounded-lg border border-[#edf1ee] px-3">
            {events.map((event) => (
              <li key={event.id} className="flex items-center justify-between gap-3 py-2 text-[10px]">
                <span className="min-w-0 truncate text-[#52665b]"><span className="font-semibold capitalize">{event.event_type}</span> · {event.credential_name}</span>
                <time className="shrink-0 text-[#92a097]" dateTime={event.created_at}>{new Date(event.created_at).toLocaleString()}</time>
              </li>
            ))}
          </ul>
        )}
      </div>

      {notice && <p role="status" className="mt-3 text-[11px] text-emerald-700">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-[11px] leading-5 text-rose-800">{error}</p>}
    </section>
  )
}

function CredentialRow({ credential, busy, onRotate, onRevoke }: { credential: AppCredential; busy: boolean; onRotate: () => void; onRevoke: () => void }) {
  const expired = new Date(credential.expires_at).getTime() <= Date.now()
  const active = credential.revoked_at === null && !expired
  const status = credential.revoked_at ? 'Revoked' : expired ? 'Expired' : 'Active'
  const statusTone = active ? 'bg-emerald-50 text-emerald-700' : 'bg-[#f1f3f1] text-[#7d8c84]'

  return (
    <li className="rounded-xl border border-[#e7eee9] bg-white p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="break-all text-xs font-semibold text-[#40574a]">{credential.name}</span>
            <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${statusTone}`}>{status}</span>
          </div>
          <p className="mt-1 text-[10px] text-[#87958d]">Expires {new Date(credential.expires_at).toLocaleString()}</p>
          <p className="mt-0.5 text-[10px] text-[#87958d]">Last used {credential.last_used_at ? new Date(credential.last_used_at).toLocaleString() : 'Never'}</p>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <button type="button" onClick={onRotate} disabled={busy || !active} className="h-7 rounded-md bg-[#edf7f0] px-2 text-[10px] font-semibold text-[#167b62] disabled:opacity-40">Rotate</button>
          <button type="button" onClick={onRevoke} disabled={busy || credential.revoked_at !== null} className="h-7 rounded-md bg-rose-50 px-2 text-[10px] font-semibold text-rose-700 disabled:opacity-40">Revoke</button>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {credential.actions.map((action) => <code key={action} className="rounded bg-[#f5f7f5] px-1.5 py-0.5 text-[9px] text-[#697b70]">{action}</code>)}
      </div>
    </li>
  )
}
