import { useState } from 'react'
import type { AuthSession, Bucket } from '../../api/types'
import { Brand } from '../../components/layout/Brand'
import { Icon } from '../../components/ui/Icon'
import { DeleteBucketDialog } from '../../features/buckets/components/BucketDialogs'
import { BucketAccessSettings } from '../../features/settings/BucketAccessSettings'
import { formatBytes, formatDate } from '../../utils/format'
import ExplorerPage from '../Explorer/ExplorerPage'

export type BucketDetailTab = 'objects' | 'settings'

interface BucketDetailPageProps {
  bucket: Bucket
  session: AuthSession
  activeTab: BucketDetailTab
  onTabChange: (tab: BucketDetailTab) => void
  onBack: () => void
  onSignOut: () => void
  onBucketUpdated: (bucket: Bucket) => void
  onDeleteBucket: (bucket: Bucket) => Promise<void>
  onDeleted: () => void
}

export default function BucketDetailPage({ bucket, session, activeTab, onTabChange, onBack, onSignOut, onBucketUpdated, onDeleteBucket, onDeleted }: BucketDetailPageProps) {
  const [showDelete, setShowDelete] = useState(false)

  const accessTone = bucket.access_mode === 'public'
    ? 'bg-amber-50 text-amber-800'
    : bucket.access_mode === 'protected'
      ? 'bg-blue-50 text-blue-800'
      : 'bg-[#edf4ef] text-[#4b705d]'

  return (
    <div className="min-h-screen bg-[#f4f7f5] text-[#172321]">
      <header className="border-b border-[#e3eae5] bg-white">
        <div className="mx-auto flex min-h-[76px] max-w-[1480px] items-center justify-between gap-4 px-5 sm:px-8 lg:px-11">
          <div className="flex min-w-0 items-center gap-4">
            <Brand compact />
            <span className="hidden h-7 w-px bg-[#e0e8e2] sm:block" />
            <button type="button" onClick={onBack} className="hidden shrink-0 text-sm font-medium text-[#63766c] transition hover:text-[#167b62] sm:inline-flex">Buckets</button>
            <Icon name="arrow-right" className="hidden size-3.5 shrink-0 text-[#a1b0a7] sm:block" />
            <span className="truncate text-sm font-semibold text-[#31483b]">{bucket.name}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold capitalize sm:text-xs ${accessTone}`}>{bucket.access_mode}</span>
            <span className="hidden max-w-52 truncate text-xs text-[#718078] md:inline">{session.user.email}</span>
            <button type="button" onClick={onBack} className="rounded-lg px-2.5 py-2 text-xs font-semibold text-[#62766b] transition hover:bg-[#f2f6f3] sm:hidden">Back</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1480px] px-4 pb-12 pt-6 sm:px-8 sm:pt-9 lg:px-11">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.15em] text-[#81958a]">Bucket</p>
            <h1 className="mt-1 break-all text-2xl font-semibold tracking-[-0.04em] text-[#18342a] sm:text-[32px]">{bucket.name}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[#74837c]">Browse objects, manage folders, and configure access for this bucket.</p>
          </div>
          <button type="button" onClick={onBack} className="hidden h-10 items-center gap-2 rounded-lg border border-[#dfe7e1] bg-white px-3 text-xs font-semibold text-[#52685c] transition hover:border-[#b8d0c1] hover:text-[#167b62] sm:inline-flex">
            <Icon name="arrow-left" className="size-4" /> All buckets
          </button>
        </div>

        <nav className="mt-7 flex gap-1 border-b border-[#dfe7e1]" aria-label={`${bucket.name} sections`}>
          <button type="button" onClick={() => onTabChange('objects')} aria-current={activeTab === 'objects' ? 'page' : undefined} className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition ${activeTab === 'objects' ? 'border-[#167b62] text-[#167b62]' : 'border-transparent text-[#75857d] hover:text-[#315844]'}`}>
            <Icon name="folder" className="size-4" /> Objects
          </button>
          <button type="button" onClick={() => onTabChange('settings')} aria-current={activeTab === 'settings' ? 'page' : undefined} className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition ${activeTab === 'settings' ? 'border-[#167b62] text-[#167b62]' : 'border-transparent text-[#75857d] hover:text-[#315844]'}`}>
            <Icon name="shield" className="size-4" /> Settings
          </button>
        </nav>

        <div className="pt-6">
          {activeTab === 'objects' ? (
            <ExplorerPage bucket={bucket} session={session} onClose={onBack} onSignOut={onSignOut} />
          ) : (
            <div className="mx-auto max-w-[1120px] space-y-5">
              <section className="rounded-2xl border border-[#e2eae4] bg-white p-5 shadow-[0_8px_28px_rgba(26,53,42,0.025)] sm:p-6">
                <div className="flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#edf4ef] text-[#39836a]"><Icon name="database" className="size-5" /></span>
                  <div>
                    <h2 className="text-base font-semibold text-[#2e4639]">Bucket details</h2>
                    <p className="mt-1 text-xs leading-5 text-[#819087]">Identifiers and limits for this bucket.</p>
                  </div>
                </div>
                <dl className="mt-5 grid gap-4 border-t border-[#edf1ee] pt-5 sm:grid-cols-2 xl:grid-cols-4">
                  <div className="min-w-0"><dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#97a39d]">Bucket ID</dt><dd className="mt-1 break-all font-mono text-xs text-[#52685c]">{bucket.id}</dd></div>
                  <div><dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#97a39d]">Created</dt><dd className="mt-1 text-xs text-[#52685c]">{formatDate(bucket.created_at)}</dd></div>
                  <div><dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#97a39d]">Quota</dt><dd className="mt-1 text-xs text-[#52685c]">{bucket.quota_bytes === null ? 'No limit' : formatBytes(bucket.quota_bytes)}</dd></div>
                  <div><dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#97a39d]">Object versioning</dt><dd className="mt-1 text-xs text-[#52685c]">On · each upload to a key creates a version</dd></div>
                </dl>
              </section>

              <BucketAccessSettings token={session.access_token} bucket={bucket} onUpdated={onBucketUpdated} onSignOut={onSignOut} />

              <section className="flex flex-col justify-between gap-4 rounded-2xl border border-rose-200 bg-white p-5 sm:flex-row sm:items-center sm:p-6">
                <div>
                  <h2 className="text-sm font-semibold text-rose-800">Delete bucket</h2>
                  <p className="mt-1 text-xs leading-5 text-[#87958d]">A bucket can only be deleted after all stored objects have been removed.</p>
                </div>
                <button type="button" onClick={() => setShowDelete(true)} className="h-10 shrink-0 rounded-lg border border-rose-200 px-4 text-xs font-semibold text-rose-700 transition hover:bg-rose-50">Delete bucket</button>
              </section>
            </div>
          )}
        </div>
      </main>

      {showDelete && <DeleteBucketDialog bucket={bucket} onClose={() => setShowDelete(false)} onDelete={async (value) => { await onDeleteBucket(value); setShowDelete(false); onDeleted() }} />}
    </div>
  )
}
