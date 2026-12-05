import { useState } from 'react'
import { Icon } from '../../components/ui/Icon'

export function ChecksumValue({ checksum, compact = false }: { checksum: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  async function copyChecksum() {
    if (!checksum) return
    try {
      await navigator.clipboard.writeText(checksum)
      setCopied(true)
      setError('')
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setError('Clipboard access is unavailable in this browser.')
    }
  }

  return (
    <div className={compact ? 'flex min-w-0 items-center gap-2' : 'space-y-2'}>
      <div className="flex min-w-0 items-start gap-2">
        <code className={`min-w-0 flex-1 break-all rounded-lg bg-[#f5f8f5] font-mono text-[#52665a] ${compact ? 'truncate px-2 py-1 text-[10px]' : 'p-2 text-[11px] leading-5'}`} title={checksum || 'Checksum unavailable'}>
          {checksum || 'Unavailable'}
        </code>
        {checksum && (
          <button type="button" onClick={() => void copyChecksum()} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#dfe8e1] px-2 text-[11px] font-semibold text-[#657a6d] hover:bg-[#f2f7f3]" title="Copy SHA-256 checksum" aria-label="Copy SHA-256 checksum">
            <Icon name={copied ? 'check' : 'copy'} className="size-3.5" />
            {!compact && (copied ? 'Copied' : 'Copy')}
          </button>
        )}
      </div>
      {error && <p role="status" className="text-[11px] text-rose-700">{error}</p>}
    </div>
  )
}
