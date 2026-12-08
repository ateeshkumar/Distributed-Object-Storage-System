import { useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, createBucketAccessToken, revokeBucketAccessTokens, updateBucketAccess } from '../../api/client'
import type { Bucket } from '../../api/types'
import { DialogShell } from '../../components/ui/DialogShell'
import { Icon } from '../../components/ui/Icon'
import { AppCredentialsPanel } from './AppCredentialsPanel'
import { errorMessage } from '../../utils/format'

export function BucketAccessDialog({ token, bucket, onClose, onUpdated, onSignOut }: { token: string; bucket: Bucket; onClose: () => void; onUpdated: (bucket: Bucket) => void; onSignOut: () => void }) {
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
      <p className="mt-2 text-xs leading-5 text-[#87958d]">Choose who can read this bucket, which websites may use browser access, and which trusted backend services have credentials.</p>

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

