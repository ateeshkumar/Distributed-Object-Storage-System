import { useEffect, useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ApiError, checkReadiness, createBucket, createBucketAccessToken, deleteBucket, getBuckets, revokeBucketAccessTokens, updateBucketAccess } from '../../services/api'
import type { AuthSession, Bucket } from '../../types/api'
import { Icon } from '../../components/ui/Icon'
import { PasskeySettings } from '../../features/auth/PasskeySettings'
import { AppCredentialsPanel } from '../../features/credentials/AppCredentialsPanel'
import ExplorerPage from '../Explorer/ExplorerPage'
import NodesPage from '../Nodes/NodesPage'
import { Brand } from '../../components/layout/Brand'
import { BucketLoading, BucketRow, EmptyBuckets, StatCard } from '../../components/storage/BucketList'
import { connectionLabel, errorMessage, expireSessionIfNeeded, formatBytes, isValidBucketName } from '../../utils/format'
import type { ConnectionState } from '../../utils/format'

type Notice = { tone: 'success' | 'error'; message: string } | null

interface BucketsPageProps {
  session: AuthSession
  onSignOut: () => void
}

function BucketsPage({ session, onSignOut }: BucketsPageProps) {
  const [buckets, setBuckets] = useState<Bucket[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [connection, setConnection] = useState<ConnectionState>('checking')
  const [notice, setNotice] = useState<Notice>(null)
  const [search, setSearch] = useState('')
  const [showCreate, setShowCreate] = useState(false)
  const [bucketToDelete, setBucketToDelete] = useState<Bucket | null>(null)
  const [bucketForAccess, setBucketForAccess] = useState<Bucket | null>(null)
  const [showPasskeys, setShowPasskeys] = useState(false)
  const [showNodes, setShowNodes] = useState(false)
  const [selectedBucket, setSelectedBucket] = useState<Bucket | null>(null)

  const token = session.access_token

  useEffect(() => {
    let active = true
    setIsLoading(true)
    setConnection('checking')

    getBuckets(token)
      .then(({ buckets: nextBuckets }) => {
        if (!active) return
        setBuckets(nextBuckets)
        setNotice(null)
      })
      .catch((error: unknown) => {
        if (!active) return
        if (error instanceof ApiError && error.status === 401) {
          onSignOut()
          return
        }
        setNotice({ tone: 'error', message: errorMessage(error) })
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    checkReadiness()
      .then(() => {
        if (active) setConnection('ready')
      })
      .catch(() => {
        if (active) setConnection('offline')
      })

    return () => {
      active = false
    }
  }, [token, onSignOut])

  const filteredBuckets = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return buckets
    return buckets.filter((bucket) => bucket.name.toLowerCase().includes(query))
  }, [buckets, search])

  const configuredQuota = buckets.reduce((total, bucket) => total + (bucket.quota_bytes ?? 0), 0)
  const limitedBuckets = buckets.filter((bucket) => bucket.quota_bytes !== null).length
  const publicBucketCount = buckets.filter((bucket) => bucket.access_mode === 'public').length
  const protectedBucketCount = buckets.filter((bucket) => bucket.access_mode === 'protected').length
  const privateBucketCount = buckets.filter((bucket) => bucket.access_mode === 'private').length

  async function handleCreateBucket(input: { name: string; quota_bytes: number | null }) {
    if (!token) return
    try {
      const created = await createBucket(token, input)
      setBuckets((current) => [created, ...current])
      setShowCreate(false)
      setNotice({ tone: 'success', message: `Bucket "${created.name}" is ready.` })
    } catch (error) {
      expireSessionIfNeeded(error, onSignOut)
      throw error
    }
  }

  async function handleDeleteBucket(bucket: Bucket) {
    if (!token) return
    try {
      await deleteBucket(token, bucket.id)
      setBuckets((current) => current.filter((item) => item.id !== bucket.id))
      setBucketToDelete(null)
      setNotice({ tone: 'success', message: `Bucket "${bucket.name}" was deleted.` })
    } catch (error) {
      expireSessionIfNeeded(error, onSignOut)
      throw error
    }
  }

  function handleBucketAccessUpdated(updated: Bucket) {
    setBuckets((current) => current.map((item) => item.id === updated.id ? updated : item))
    setBucketForAccess(updated)
  }

  return (
    <div className="min-h-screen bg-[#f4f7f5] text-[#172321] lg:flex">
      <aside className="hidden w-[254px] shrink-0 flex-col bg-[#102720] px-5 py-6 text-white lg:flex">
        <Brand light />

        <div className="mt-12 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-100/45">
          Workspace
        </div>
        <nav className="mt-3 space-y-1" aria-label="Main navigation">
          <div className="flex items-center gap-3 rounded-xl bg-white/10 px-3 py-3 text-sm font-semibold text-white ring-1 ring-inset ring-white/5">
            <Icon name="folder" className="size-[18px] text-emerald-300" />
            Buckets
            <span className="ml-auto rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-emerald-50/80">
              {buckets.length}
            </span>
          </div>
        </nav>

        <div className="mt-auto rounded-2xl border border-white/10 bg-white/[0.045] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-50/80">
            <span className={`size-2 rounded-full ${connection === 'ready' ? 'bg-emerald-400' : connection === 'offline' ? 'bg-rose-400' : 'animate-pulse bg-amber-300'}`} />
            {connectionLabel(connection)}
          </div>
          <p className="mt-2 text-xs leading-5 text-emerald-50/45">
            API and database connection
          </p>
          <div className="mt-4 border-t border-white/10 pt-4">
            <div className="flex items-center gap-3">
              <Avatar email={session.user.email} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-white">{session.user.email}</p>
                <p className="mt-0.5 text-[11px] text-emerald-50/45">Personal workspace</p>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                title="Sign out"
                aria-label="Sign out"
                className="rounded-lg p-2 text-emerald-50/50 transition hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
              >
                <Icon name="logout" className="size-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-[1480px] px-5 pb-12 sm:px-8 lg:px-11">
          <header className="flex min-h-[82px] items-center justify-between border-b border-[#e3eae5]">
            <div className="flex items-center gap-3 lg:hidden">
              <Brand compact />
              <span className="h-5 w-px bg-[#dbe4de]" />
              <span className="text-sm font-semibold text-[#4b5d55]">Buckets</span>
            </div>
            <div className="hidden text-xs font-medium text-[#81918a] lg:block">
              Storage <span className="mx-2 text-[#bcc7c0]">/</span> <span className="text-[#52645c]">Buckets</span>
            </div>
            <div className="ml-auto flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowNodes(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-[#dfe7e1] bg-white px-2.5 py-2 text-xs font-semibold text-[#486256] transition hover:border-[#a9c9b4] hover:text-[#167b62] sm:px-3"
                aria-label="View storage nodes"
              >
                <Icon name="database" className="size-4" />
                <span className="hidden sm:inline">Storage nodes</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPasskeys(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-[#dfe7e1] bg-white px-2.5 py-2 text-xs font-semibold text-[#486256] transition hover:border-[#a9c9b4] hover:text-[#167b62] sm:px-3"
                aria-label="Manage passkeys"
              >
                <Icon name="fingerprint" className="size-4" />
                <span className="hidden sm:inline">Passkeys</span>
              </button>
              <ConnectionBadge state={connection} />
              <div className="hidden h-7 w-px bg-[#e0e8e2] sm:block" />
              <button
                type="button"
                onClick={onSignOut}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-[#64736d] transition hover:bg-white hover:text-[#172321] sm:hidden"
                aria-label="Sign out"
              >
                <Icon name="logout" className="size-4" />
              </button>
              <span className="hidden max-w-48 truncate text-xs font-medium text-[#65756e] sm:block">
                {session.user.email}
              </span>
              <Avatar email={session.user.email} />
              <button
                type="button"
                onClick={onSignOut}
                className="hidden rounded-lg p-2 text-[#83918b] transition hover:bg-white hover:text-[#172321] sm:block"
                title="Sign out"
                aria-label="Sign out"
              >
                <Icon name="logout" className="size-[17px]" />
              </button>
            </div>
          </header>

          <section className="pb-8 pt-8 sm:pt-10">
            <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
              <div>
                <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#d9e7de] bg-white/70 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-[#527365]">
                  <Icon name="spark" className="size-3.5 text-[#16866c]" />
                  YOUR STORAGE WORKSPACE
                </div>
                <h1 className="text-[32px] font-semibold tracking-[-0.04em] text-[#18342a] sm:text-[38px]">
                  Buckets
                </h1>
                <p className="mt-2 max-w-xl text-sm leading-6 text-[#74837c]">
                  Organize your objects into secure, private containers.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#167b62] px-4 text-sm font-semibold text-white shadow-[0_5px_14px_rgba(22,123,98,0.18)] transition hover:bg-[#116b55] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#167b62]"
              >
                <Icon name="plus" className="size-[18px]" />
                Create bucket
              </button>
            </div>

            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              <StatCard
                icon="folder"
                label="Total buckets"
                value={buckets.length.toLocaleString()}
                detail="In your workspace"
                tone="green"
              />
              <StatCard
                icon="database"
                label="Quota assigned"
                value={limitedBuckets ? formatBytes(configuredQuota) : 'â€”'}
                detail={limitedBuckets ? `Across ${limitedBuckets} limited ${limitedBuckets === 1 ? 'bucket' : 'buckets'}` : 'No bucket limits set'}
                tone="blue"
              />
              <StatCard
                icon="shield"
                label="Access"
                value={buckets.length ? `${publicBucketCount} public` : '—'}
                detail={`${protectedBucketCount} protected · ${privateBucketCount} private`}
                tone="sand"
              />
            </div>

            <div className="mt-9 flex flex-col gap-4 border-b border-[#e3eae5] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold tracking-[-0.02em] text-[#243a30]">All buckets</h2>
                <p className="mt-1 text-xs text-[#84928c]">
                  {buckets.length === 1 ? '1 bucket' : `${buckets.length} buckets`} in this workspace
                </p>
              </div>
              <label className="relative block w-full sm:max-w-[280px]">
                <span className="sr-only">Search buckets</span>
                <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#9aa7a1]" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search buckets"
                  className="h-10 w-full rounded-xl border border-[#dfe7e2] bg-white pl-9 pr-3 text-sm text-[#263b32] outline-none transition placeholder:text-[#a3aea8] focus:border-[#68a88d] focus:ring-4 focus:ring-[#198567]/10"
                />
              </label>
            </div>

            {notice && (
              <div
                role={notice.tone === 'error' ? 'alert' : 'status'}
                className={`mt-5 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${notice.tone === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}
              >
                <Icon name={notice.tone === 'error' ? 'shield' : 'check'} className="mt-0.5 size-4 shrink-0" />
                <span>{notice.message}</span>
                <button
                  type="button"
                  className="ml-auto rounded p-0.5 opacity-60 hover:opacity-100"
                  onClick={() => setNotice(null)}
                  aria-label="Dismiss message"
                >
                  <Icon name="close" className="size-4" />
                </button>
              </div>
            )}

            <div className="mt-5 overflow-hidden rounded-2xl border border-[#e3eae5] bg-white shadow-[0_10px_32px_rgba(26,53,42,0.035)]">
              <div className="hidden grid-cols-[minmax(240px,1.6fr)_minmax(130px,0.8fr)_minmax(145px,0.9fr)_minmax(130px,0.8fr)_84px] gap-4 border-b border-[#edf1ee] bg-[#fbfcfb] px-6 py-3 text-[10px] font-bold uppercase tracking-[0.14em] text-[#98a49e] md:grid">
                <span>Bucket name</span>
                <span>Quota limit</span>
                <span>Created</span>
                <span>Bucket ID</span>
                <span className="text-center">Manage</span>
              </div>

              {isLoading ? (
                <BucketLoading />
              ) : filteredBuckets.length > 0 ? (
                <div className="divide-y divide-[#edf1ee]">
                  {filteredBuckets.map((bucket) => (
                    <BucketRow key={bucket.id} bucket={bucket} onDelete={() => setBucketToDelete(bucket)} onOpen={() => setSelectedBucket(bucket)} onAccess={() => setBucketForAccess(bucket)} />
                  ))}
                </div>
              ) : search ? (
                <div className="px-6 py-16 text-center">
                  <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-[#f0f4f1] text-[#7d9287]">
                    <Icon name="search" className="size-5" />
                  </div>
                  <h3 className="mt-4 text-sm font-semibold text-[#34483e]">No matching buckets</h3>
                  <p className="mt-1 text-sm text-[#8b9992]">Try another name or clear your search.</p>
                  <button type="button" onClick={() => setSearch('')} className="mt-4 text-sm font-semibold text-[#167b62] hover:text-[#105f4c]">
                    Clear search
                  </button>
                </div>
              ) : (
                <EmptyBuckets onCreate={() => setShowCreate(true)} />
              )}
            </div>

            <p className="mt-4 text-center text-[11px] text-[#9aa69f]">
              Bucket names are private to your account. Empty buckets can be deleted at any time.
            </p>
          </section>
        </div>
      </main>

      {showCreate && <CreateBucketDialog onClose={() => setShowCreate(false)} onCreate={handleCreateBucket} />}
      {bucketForAccess && <BucketAccessDialog key={bucketForAccess.id} token={token} bucket={bucketForAccess} onClose={() => setBucketForAccess(null)} onUpdated={handleBucketAccessUpdated} onSignOut={onSignOut} />}
      {bucketToDelete && (
        <DeleteBucketDialog
          bucket={bucketToDelete}
          onClose={() => setBucketToDelete(null)}
          onDelete={handleDeleteBucket}
        />
      )}
      {showPasskeys && <PasskeySettings token={token} onClose={() => setShowPasskeys(false)} />}
      {showNodes && <NodesPage token={token} onClose={() => setShowNodes(false)} onSignOut={onSignOut} />}
      {selectedBucket && <ExplorerPage bucket={selectedBucket} session={session} onClose={() => setSelectedBucket(null)} onSignOut={onSignOut} />}
    </div>
  )
}

interface CreateBucketDialogProps {
  onClose: () => void
  onCreate: (input: { name: string; quota_bytes: number | null }) => Promise<void>
}

function CreateBucketDialog({ onClose, onCreate }: CreateBucketDialogProps) {
  const [name, setName] = useState('')
  const [quotaGB, setQuotaGB] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const cleanName = name.trim()
  const nameIsValid = isValidBucketName(cleanName)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const quotaNumber = quotaGB === '' ? null : Number(quotaGB)
    const quotaBytes = quotaNumber === null ? null : Math.round(quotaNumber * 1024 ** 3)

    if (!nameIsValid) {
      setError('Use 3â€“63 lowercase letters, numbers, dots, or hyphens. Start and end with a letter or number.')
      return
    }
    if (quotaNumber !== null && (!Number.isFinite(quotaNumber) || quotaNumber < 0 || !Number.isSafeInteger(quotaBytes))) {
      setError('Enter a valid quota in GB, or leave it empty for no limit.')
      return
    }

    setIsSubmitting(true)
    try {
      await onCreate({ name: cleanName, quota_bytes: quotaBytes })
    } catch (submitError) {
      setError(errorMessage(submitError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <DialogShell onClose={onClose} labelledBy="create-bucket-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]">
        <Icon name="folder" className="size-5" />
      </div>
      <h2 id="create-bucket-title" className="text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Create a bucket</h2>
      <p className="mt-1.5 text-sm leading-6 text-[#7d8c84]">Give this private container a name and optional storage limit.</p>

      <form className="mt-6 space-y-4" onSubmit={submit}>
        <label className="block">
          <span className="mb-2 block text-xs font-semibold text-[#475b50]">Bucket name</span>
          <input
            autoFocus
            required
            minLength={3}
            maxLength={63}
            value={name}
            onChange={(event) => setName(event.target.value.toLowerCase().replace(/\s/g, '-'))}
            placeholder="e.g. product-images"
            className="h-11 w-full rounded-xl border border-[#dfe7e1] px-3.5 text-sm text-[#20362b] outline-none transition placeholder:text-[#aab5ae] focus:border-[#69a68c] focus:ring-4 focus:ring-[#198567]/10"
          />
          <span className="mt-1.5 block text-[11px] text-[#97a39d]">Lowercase letters, numbers, dots, and hyphens.</span>
        </label>

        <label className="block">
          <span className="mb-2 block text-xs font-semibold text-[#475b50]">Quota limit <span className="font-normal text-[#98a39d]">(optional)</span></span>
          <span className="relative block">
            <input
              type="number"
              min="0"
              step="0.1"
              value={quotaGB}
              onChange={(event) => setQuotaGB(event.target.value)}
              placeholder="No limit"
              className="h-11 w-full rounded-xl border border-[#dfe7e1] px-3.5 pr-14 text-sm text-[#20362b] outline-none transition placeholder:text-[#aab5ae] focus:border-[#69a68c] focus:ring-4 focus:ring-[#198567]/10"
            />
            <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-[#8d9b93]">GB</span>
          </span>
          <span className="mt-1.5 block text-[11px] text-[#97a39d]">Leave empty for an unlimited quota.</span>
        </label>

        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-800">{error}</p>}

        <div className="flex justify-end gap-2 border-t border-[#edf1ee] pt-4">
          <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 text-sm font-semibold text-[#697a71] transition hover:bg-[#f1f5f2]">Cancel</button>
          <button type="submit" disabled={isSubmitting || !nameIsValid} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#167b62] px-4 text-sm font-semibold text-white transition hover:bg-[#116b55] disabled:cursor-not-allowed disabled:opacity-50">
            {isSubmitting && <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
            Create bucket
          </button>
        </div>
      </form>
    </DialogShell>
  )
}

function BucketAccessDialog({ token, bucket, onClose, onUpdated, onSignOut }: { token: string; bucket: Bucket; onClose: () => void; onUpdated: (bucket: Bucket) => void; onSignOut: () => void }) {
  const [accessMode, setAccessMode] = useState<Bucket['access_mode']>(bucket.access_mode)
  const [originsText, setOriginsText] = useState(bucket.allowed_origins.join('\n'))
  const [saving, setSaving] = useState(false)
  const [tokenBusy, setTokenBusy] = useState(false)
  const [accessToken, setAccessToken] = useState('')
  const [tokenExpiresAt, setTokenExpiresAt] = useState('')
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const origins = originsText.split(/\r?\n/).map((origin) => origin.trim()).filter(Boolean)

  async function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const updated = await updateBucketAccess(token, bucket.id, { access_mode: accessMode, allowed_origins: origins })
      onUpdated(updated)
      setOriginsText(updated.allowed_origins.join('\n'))
      if (bucket.access_mode !== updated.access_mode || updated.access_mode === 'private') {
        setAccessToken('')
        setTokenExpiresAt('')
        setNotice(updated.access_mode === 'private' ? 'Private mode is active; public links and bucket tokens were revoked.' : 'Access mode changed. Previous bucket tokens and object share links were revoked.')
      } else {
        setNotice('Bucket access settings saved.')
      }
    } catch (saveError) {
      if (saveError instanceof ApiError && saveError.status === 401) onSignOut()
      else setError(errorMessage(saveError))
    } finally {
      setSaving(false)
    }
  }

  async function issueToken() {
    setTokenBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await createBucketAccessToken(token, bucket.id)
      setAccessToken(result.token)
      setTokenExpiresAt(result.expires_at)
    } catch (tokenError) {
      if (tokenError instanceof ApiError && tokenError.status === 401) onSignOut()
      else setError(errorMessage(tokenError))
    } finally {
      setTokenBusy(false)
    }
  }

  async function revokeTokens() {
    setTokenBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await revokeBucketAccessTokens(token, bucket.id)
      setAccessToken('')
      setTokenExpiresAt('')
      setNotice(result.revoked ? `Revoked ${result.revoked} bucket token${result.revoked === 1 ? '' : 's'}.` : 'No active bucket tokens were found.')
    } catch (tokenError) {
      if (tokenError instanceof ApiError && tokenError.status === 401) onSignOut()
      else setError(errorMessage(tokenError))
    } finally {
      setTokenBusy(false)
    }
  }

  async function copyToken() {
    try {
      await navigator.clipboard.writeText(accessToken)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Clipboard access is unavailable. Select and copy the token from the field.')
    }
  }

  return (
    <DialogShell onClose={onClose} labelledBy="bucket-access-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]"><Icon name="shield" className="size-5" /></div>
      <h2 id="bucket-access-title" className="break-all text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Bucket access</h2>
      <p className="mt-1 text-sm text-[#7d8c84]">{bucket.name}</p>

      <form className="mt-5 space-y-4" onSubmit={savePolicy}>
        <label className="block">
          <span className="mb-2 block text-xs font-semibold text-[#475b50]">Access mode</span>
          <select value={accessMode} onChange={(event) => setAccessMode(event.target.value as Bucket['access_mode'])} className="h-11 w-full rounded-lg border border-[#dfe7e1] bg-white px-3 text-sm text-[#20362b] outline-none focus:border-[#69a68c]">
            <option value="private">Private</option>
            <option value="protected">Protected (token required)</option>
            <option value="public">Public (no token required)</option>
          </select>
        </label>

        <label className="block">
          <span className="mb-2 block text-xs font-semibold text-[#475b50]">Allowed website origins <span className="font-normal text-[#98a39d]">(optional, one per line)</span></span>
          <textarea value={originsText} onChange={(event) => setOriginsText(event.target.value)} rows={3} placeholder={'https://app.example.com\nhttp://localhost:5173'} className="w-full resize-y rounded-lg border border-[#dfe7e1] px-3 py-2.5 font-mono text-xs text-[#20362b] outline-none placeholder:text-[#aab5ae] focus:border-[#69a68c]" />
          <span className="mt-1 block text-[10px] leading-4 text-[#97a39d]">Enter exact origins only, including scheme and port when needed. No paths or wildcards.</span>
        </label>

        <div className={`rounded-lg px-3 py-2.5 text-xs leading-5 ${accessMode === 'public' ? 'bg-amber-50 text-amber-900' : accessMode === 'protected' ? 'bg-blue-50 text-blue-900' : 'bg-[#f3f7f4] text-[#60766a]'}`}>
          {accessMode === 'public' ? 'Anyone can list keys and read all available versions. CORS limits browsers, but does not stop curl or other servers.' : accessMode === 'protected' ? 'Reads require the X-Bucket-Token header. An origin list additionally restricts browser requests; the token is the actual access credential.' : 'Bucket-wide public reads are disabled. Saving Private also revokes all existing object share links and bucket tokens.'}
        </div>

        <div className="flex justify-end gap-2 border-t border-[#edf1ee] pt-4">
          <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 text-sm font-semibold text-[#697a71] transition hover:bg-[#f1f5f2]">Close</button>
          <button type="submit" disabled={saving} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#167b62] px-4 text-sm font-semibold text-white transition hover:bg-[#116b55] disabled:opacity-50">{saving ? 'Saving…' : 'Save access'}</button>
        </div>
      </form>

      {bucket.access_mode === 'protected' && accessMode === 'protected' && (
        <section className="mt-5 border-t border-[#edf1ee] pt-4">
          <h3 className="text-xs font-semibold text-[#475b50]">Read token</h3>
          <p className="mt-1 text-[11px] leading-5 text-[#87958d]">Tokens expire after 30 days. Copy the token now; the full value is only shown once.</p>
          {accessToken && (
            <div className="mt-3">
              <input aria-label="New bucket read token" readOnly value={accessToken} onFocus={(event) => event.currentTarget.select()} className="h-10 w-full rounded-lg border border-[#dce7df] bg-[#fbfdfb] px-3 font-mono text-[11px] text-[#40574a]" />
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="text-[10px] text-[#8a9891]">Expires {new Date(tokenExpiresAt).toLocaleString()}</span>
                <button type="button" onClick={() => void copyToken()} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#e5f2ea] px-2.5 text-[11px] font-semibold text-[#167b62] hover:bg-[#d9ecdf]"><Icon name={copied ? 'check' : 'copy'} className="size-3.5" />{copied ? 'Copied' : 'Copy'}</button>
              </div>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => void issueToken()} disabled={tokenBusy} className="h-9 rounded-lg bg-[#e5f2ea] px-3 text-xs font-semibold text-[#167b62] hover:bg-[#d9ecdf] disabled:opacity-50">{tokenBusy ? 'Working…' : 'Create token'}</button>
            <button type="button" onClick={() => void revokeTokens()} disabled={tokenBusy} className="h-9 rounded-lg px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">Revoke all tokens</button>
          </div>
          <code className="mt-3 block break-all rounded-lg bg-[#f5f7f5] px-3 py-2 text-[10px] leading-5 text-[#697b70]">GET /api/v1/access/buckets/{bucket.id}/objects?key=&lt;encoded-key&gt;&amp;v=1<br />Header: X-Bucket-Token: &lt;token&gt;</code>
        </section>
      )}

      <AppCredentialsPanel token={token} bucket={bucket} onSignOut={onSignOut} />

      {notice && <p role="status" className="mt-3 text-xs text-emerald-700">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-800">{error}</p>}
    </DialogShell>
  )
}

interface DeleteBucketDialogProps {
  bucket: Bucket
  onClose: () => void
  onDelete: (bucket: Bucket) => Promise<void>
}

function DeleteBucketDialog({ bucket, onClose, onDelete }: DeleteBucketDialogProps) {
  const [error, setError] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)

  async function confirmDelete() {
    setError('')
    setIsDeleting(true)
    try {
      await onDelete(bucket)
    } catch (deleteError) {
      setError(errorMessage(deleteError))
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <DialogShell onClose={onClose} labelledBy="delete-bucket-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
        <Icon name="trash" className="size-5" />
      </div>
      <h2 id="delete-bucket-title" className="text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Delete this bucket?</h2>
      <p className="mt-2 text-sm leading-6 text-[#7d8c84]">
        <span className="font-semibold text-[#42594d]">{bucket.name}</span> will be removed from your workspace. The bucket must be empty before it can be deleted.
      </p>
      {error && <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-800">{error}</p>}
      <div className="mt-6 flex justify-end gap-2 border-t border-[#edf1ee] pt-4">
        <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 text-sm font-semibold text-[#697a71] transition hover:bg-[#f1f5f2]">Cancel</button>
        <button type="button" onClick={confirmDelete} disabled={isDeleting} className="inline-flex h-10 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50">
          {isDeleting && <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
          Delete bucket
        </button>
      </div>
    </DialogShell>
  )
}

interface DialogShellProps {
  children: ReactNode
  onClose: () => void
  labelledBy: string
}

function DialogShell({ children, onClose, labelledBy }: DialogShellProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#102720]/45 p-4 backdrop-blur-[3px]"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
      onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className="max-h-[calc(100vh-2rem)] w-full max-w-[440px] overflow-y-auto rounded-[22px] border border-white/70 bg-white p-6 shadow-[0_24px_90px_rgba(12,35,26,0.24)] sm:p-7"
      >
        {children}
      </section>
    </div>
  )
}

function Avatar({ email }: { email: string }) {
  const initials = email.split('@')[0].slice(0, 2).toUpperCase() || 'OS'
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-[#d8e8dd] bg-[#e8f2eb] text-[10px] font-bold text-[#38735b]" aria-label={`Signed in as ${email}`}>
      {initials}
    </span>
  )
}

function ConnectionBadge({ state }: { state: ConnectionState }) {
  const styles = {
    checking: 'border-[#e8dfc9] bg-[#faf6ec] text-[#917640]',
    ready: 'border-[#d6e9dd] bg-[#edf7f0] text-[#4f8165]',
    offline: 'border-rose-200 bg-rose-50 text-rose-700',
  }
  const dot = {
    checking: 'animate-pulse bg-amber-400',
    ready: 'bg-emerald-500',
    offline: 'bg-rose-500',
  }

  return (
    <span className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1.5 text-[10px] font-semibold ${styles[state]}`}>
      <span className={`size-1.5 rounded-full ${dot[state]}`} />
      <span className="hidden sm:inline">{connectionLabel(state)}</span>
      <span className="sm:hidden">{state === 'ready' ? 'Online' : state === 'offline' ? 'Offline' : 'â€¦'}</span>
    </span>
  )
}

export default BucketsPage
