import { useState } from 'react'
import type { Bucket } from '../../../api/types'
import { Icon } from '../../../components/ui/Icon'
import { formatBytes, formatDate } from '../../../utils/format'

export function BucketRow({ bucket, onDelete, onOpen, onAccess }: { bucket: Bucket; onDelete: () => void; onOpen: () => void; onAccess: () => void }) {
  const [copiedID, setCopiedID] = useState(false)
  const accessTone = bucket.access_mode === 'public'
    ? 'bg-amber-50 text-amber-800'
    : bucket.access_mode === 'protected'
      ? 'bg-blue-50 text-blue-800'
      : 'bg-[#f0f4f1] text-[#63766b]'

  async function copyBucketID() {
    try {
      await navigator.clipboard.writeText(bucket.id)
      setCopiedID(true)
      window.setTimeout(() => setCopiedID(false), 1600)
    } catch {
      setCopiedID(false)
    }
  }

  return (
    <div className="grid gap-3 px-4 py-4 transition hover:bg-[#fbfdfb] sm:px-6 md:grid-cols-[minmax(240px,1.6fr)_minmax(130px,0.8fr)_minmax(145px,0.9fr)_minmax(130px,0.8fr)_84px] md:items-center md:gap-4">
      <button type="button" onClick={onOpen} className="group flex min-w-0 items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#167b62]">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#eaf4ed] text-[#37866b]">
          <Icon name="folder" className="size-[18px]" />
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold text-[#2b4035] transition group-hover:text-[#167b62]">{bucket.name}</span>
            <span className={`hidden shrink-0 rounded-full px-2 py-0.5 text-[9px] font-semibold capitalize sm:inline-flex ${accessTone}`}>{bucket.access_mode}</span>
            <Icon name="arrow-right" className="size-3.5 shrink-0 text-[#a1b0a7]" />
          </span>
          <span className="mt-1 block text-[11px] text-[#9aa69f] md:hidden">Created {formatDate(bucket.created_at)}</span>
          <span className="mt-1 hidden text-[11px] text-[#92a096] md:block">Access: {bucket.access_mode}</span>
        </span>
      </button>
      <div className="flex items-center justify-between text-xs text-[#67786f] md:block">
        <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#a1aca6] md:hidden">Quota</span>
        <span>{bucket.quota_bytes === null ? 'No limit' : formatBytes(bucket.quota_bytes)}</span>
      </div>
      <div className="hidden text-xs text-[#718078] md:block">{formatDate(bucket.created_at)}</div>
      <div className="flex items-center justify-between text-xs text-[#89968f] md:block">
        <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#a1aca6] md:hidden">ID</span>
        <button type="button" onClick={() => void copyBucketID()} aria-label={`${copiedID ? 'Copied' : 'Copy'} full ID for ${bucket.name}`} title={copiedID ? 'Copied' : 'Copy bucket ID'} className="inline-flex max-w-full items-start gap-1.5 rounded-md bg-[#f3f6f3] px-2 py-1 text-left transition hover:bg-[#eaf2ec] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#167b62]">
          <code className="break-all font-mono text-[10px] leading-4 text-[#5c7165]">{bucket.id}</code>
          <Icon name={copiedID ? 'check' : 'copy'} className="mt-0.5 size-3.5 shrink-0 text-[#718078]" />
        </button>
      </div>
      <div className="ml-auto flex items-center gap-1 md:ml-0">
        <button
          type="button"
          onClick={onAccess}
          aria-label={`Configure ${bucket.name} access`}
          title={`Configure access (${bucket.access_mode})`}
          className="flex size-9 items-center justify-center rounded-lg text-[#73887b] transition hover:bg-[#eef5ef] hover:text-[#167b62] focus-visible:outline-2 focus-visible:outline-[#167b62]"
        >
          <Icon name="shield" className="size-[17px]" />
        </button>
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete ${bucket.name}`}
          title="Delete bucket"
          className="flex size-9 items-center justify-center rounded-lg text-[#a0aaa4] transition hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-2 focus-visible:outline-rose-500"
        >
          <Icon name="trash" className="size-[17px]" />
        </button>
      </div>
    </div>
  )
}

export function EmptyBuckets({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="px-6 py-16 text-center sm:py-20">
      <div className="relative mx-auto flex size-[76px] items-center justify-center rounded-[24px] bg-[#eaf4ed] text-[#3e876c]">
        <Icon name="folder" className="size-8" />
        <span className="absolute -right-1 -top-1 flex size-7 items-center justify-center rounded-full border-4 border-white bg-[#167b62] text-white">
          <Icon name="plus" className="size-3.5" />
        </span>
      </div>
      <h3 className="mt-5 text-base font-semibold tracking-[-0.02em] text-[#2c4337]">Your workspace is ready</h3>
      <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-[#87958d]">
        Create your first bucket to give your objects a private, organized home.
      </p>
      <button type="button" onClick={onCreate} className="mt-5 inline-flex h-10 items-center gap-2 rounded-lg bg-[#e5f2ea] px-4 text-sm font-semibold text-[#167b62] transition hover:bg-[#d9ecdf]">
        <Icon name="plus" className="size-4" />
        Create your first bucket
      </button>
    </div>
  )
}

export function BucketLoading() {
  return (
    <div className="divide-y divide-[#edf1ee]" aria-label="Loading buckets">
      {[0, 1, 2].map((item) => (
        <div key={item} className="flex items-center gap-3 px-5 py-5 sm:px-6">
          <span className="size-10 animate-pulse rounded-xl bg-[#edf2ee]" />
          <div className="flex-1 space-y-2">
            <span className="block h-3 w-36 animate-pulse rounded bg-[#edf2ee]" />
            <span className="block h-2.5 w-24 animate-pulse rounded bg-[#f1f4f1]" />
          </div>
          <span className="hidden h-3 w-20 animate-pulse rounded bg-[#edf2ee] sm:block" />
        </div>
      ))}
    </div>
  )
}

export function StatCard({ icon, label, value, detail, tone }: { icon: 'database' | 'folder' | 'shield'; label: string; value: string; detail: string; tone: 'blue' | 'green' | 'sand' }) {
  const toneStyles = {
    blue: 'bg-[#edf4f4] text-[#4d837e]',
    green: 'bg-[#eaf4ed] text-[#37866b]',
    sand: 'bg-[#f7f1e7] text-[#a5854a]',
  }

  return (
    <div className="rounded-2xl border border-[#e3eae5] bg-white p-4 shadow-[0_4px_20px_rgba(26,53,42,0.025)] sm:p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-[#829088]">{label}</span>
        <span className={`flex size-9 items-center justify-center rounded-xl ${toneStyles[tone]}`}>
          <Icon name={icon} className="size-[17px]" />
        </span>
      </div>
      <p className="mt-3 text-[25px] font-semibold tracking-[-0.045em] text-[#213a2e]">{value}</p>
      <p className="mt-1 text-[11px] text-[#98a49d]">{detail}</p>
    </div>
  )
}

