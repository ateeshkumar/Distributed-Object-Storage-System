import { useState } from 'react'
import { Icon } from '../../components/ui/Icon'
import { connectionLabel } from '../../utils/format'
import type { ConnectionState } from '../../utils/format'

const listObjectsExample = `curl "$OBJECTSTORE_API_BASE_URL/api/v1/buckets/$OBJECTSTORE_BUCKET_ID/objects?limit=50&offset=0" \\
  -H "Authorization: Bearer $OBJECTSTORE_APP_CREDENTIAL" \\
  -H "Accept: application/json"`

interface DeveloperQuickstartProps {
  connection: ConnectionState
  hasBucket: boolean
  onCreateCredential: () => void
}

export function DeveloperQuickstart({ connection, hasBucket, onCreateCredential }: DeveloperQuickstartProps) {
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)

  async function copyExample() {
    try {
      await navigator.clipboard.writeText(listObjectsExample)
      setCopied(true)
      setCopyError(false)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
      setCopyError(true)
    }
  }

  return (
    <section className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(260px,0.8fr)]" aria-label="Developer quickstart">
      <div className="overflow-hidden rounded-2xl border border-[#dce4e2] bg-white shadow-[0_8px_28px_rgba(25,42,48,0.035)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf1f0] px-4 py-3.5 sm:px-5">
          <div>
            <p className="text-sm font-semibold text-[#213a3b]">Quickstart</p>
            <p className="mt-0.5 text-[11px] text-[#82908f]">List objects with the v1 HTTP API</p>
          </div>
          <button type="button" onClick={() => void copyExample()} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e1e8e6] bg-white px-2.5 text-[11px] font-semibold text-[#586b6b] transition hover:border-[#b8cfcb] hover:text-[#167b70] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#167b70]">
            <Icon name={copied ? 'check' : 'copy'} className="size-3.5" />
            {copied ? 'Copied' : 'Copy request'}
          </button>
        </div>
        <pre className="overflow-x-auto bg-[#111b20] px-4 py-4 text-[11px] leading-[1.8] text-[#d8e5e4] sm:px-5"><code>{listObjectsExample}</code></pre>
        {copyError && <p role="status" className="px-4 pt-2 text-[10px] text-rose-700 sm:px-5">Clipboard access is unavailable. Select the command and copy it.</p>}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
          <p className="max-w-lg text-[11px] leading-5 text-[#7d8b89]">Use a bucket-scoped app credential from a trusted backend. Keep the secret out of browser code.</p>
          <button type="button" onClick={onCreateCredential} className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-[#167b70] transition hover:text-[#105d56] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#167b70]">
            {hasBucket ? 'Manage credentials' : 'Create first bucket'} <Icon name="arrow-right" className="size-3.5" />
          </button>
        </div>
      </div>
      <aside className="flex flex-col justify-between rounded-2xl border border-[#243b3e] bg-[#17292d] p-4 text-white shadow-[0_8px_28px_rgba(25,42,48,0.08)] sm:p-5">
        <div>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-semibold text-[#e2edeb]">API connection</p>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-2 py-1 text-[10px] font-medium text-[#cfddda]">
              <span className={`size-1.5 rounded-full ${connection === 'ready' ? 'bg-[#72d4b1]' : connection === 'offline' ? 'bg-[#ef8e8e]' : 'animate-pulse bg-[#e8c37b]'}`} />
              {connectionLabel(connection)}
            </span>
          </div>
          <p className="mt-4 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#92a9a5]">API route prefix</p>
          <code className="mt-1.5 block font-mono text-xl font-semibold tracking-[-0.03em] text-white">/api/v1</code>
          <p className="mt-2 text-[11px] leading-5 text-[#9db0ad]">JSON metadata endpoints and raw byte transfers. S3-inspired object model; AWS S3 protocol is not supported.</p>
        </div>
        <div className="mt-5 border-t border-white/10 pt-3 text-[10px] leading-5 text-[#92a9a5]">
          <span className="font-mono text-[#c5d8d4]">Authorization: Bearer &lt;credential&gt;</span>
          <span className="mx-1.5 text-white/30">/</span>
          per-bucket permissions
        </div>
      </aside>
    </section>
  )
}
