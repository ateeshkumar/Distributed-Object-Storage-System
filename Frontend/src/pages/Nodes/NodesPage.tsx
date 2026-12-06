import { useEffect, useState } from 'react'
import { Icon } from '../../components/ui/Icon'
import { ApiError, getMonitoringHealth, getStorageNodes } from '../../services/api'
import type { MonitoringHealth, StorageNode } from '../../types/api'
import { errorMessage, formatBytes } from '../../utils/format'

interface NodesPageProps {
  token: string
  onClose: () => void
  onSignOut: () => void
}

export default function NodesPage({ token, onClose, onSignOut }: NodesPageProps) {
  const [nodes, setNodes] = useState<StorageNode[]>([])
  const [health, setHealth] = useState<MonitoringHealth | null>(null)
  const [nodeError, setNodeError] = useState('')
  const [healthError, setHealthError] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [refreshID, setRefreshID] = useState(0)

  useEffect(() => {
    let active = true
    let loadingRequest = false

    async function refresh() {
      if (loadingRequest) return
      loadingRequest = true
      setIsRefreshing(true)
      const [nodeResult, healthResult] = await Promise.allSettled([
        getStorageNodes(token),
        getMonitoringHealth(token),
      ])
      if (active) {
        if (nodeResult.status === 'fulfilled') {
          setNodes(nodeResult.value.nodes)
          setNodeError('')
        } else if (nodeResult.reason instanceof ApiError && nodeResult.reason.status === 401) {
          onSignOut()
        } else {
          setNodeError(errorMessage(nodeResult.reason))
        }

        if (healthResult.status === 'fulfilled') {
          setHealth(healthResult.value)
          setHealthError('')
        } else if (healthResult.reason instanceof ApiError && healthResult.reason.status === 401) {
          onSignOut()
        } else {
          setHealthError(errorMessage(healthResult.reason))
        }
        setIsLoading(false)
        setIsRefreshing(false)
      }
      loadingRequest = false
    }

    void refresh()
    const interval = window.setInterval(() => void refresh(), 10_000)
    return () => {
      active = false
      window.clearInterval(interval)
    }
  }, [token, onSignOut, refreshID])

  const totalCapacity = nodes.reduce((sum, node) => sum + node.capacity_bytes, 0)
  const totalUsed = nodes.reduce((sum, node) => sum + node.used_bytes, 0)
  const healthyCount = nodes.filter((node) => node.status === 'healthy').length

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-[#102720]/55 p-0 backdrop-blur-sm sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="nodes-title"
        onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}
        className="mx-auto flex min-h-full w-full max-w-6xl flex-col overflow-hidden bg-[#f4f7f5] shadow-2xl sm:my-6 sm:min-h-[min(780px,calc(100vh-3rem))] sm:rounded-[26px]"
      >
        <header className="flex min-h-[76px] items-center justify-between border-b border-[#e1e9e3] bg-white px-4 sm:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#eaf4ed] text-[#27765d]"><Icon name="database" className="size-5" /></span>
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-[#91a098]">Storage workspace</p>
              <h1 id="nodes-title" className="truncate text-lg font-semibold tracking-[-0.02em] text-[#1d382c]">Storage nodes</h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden text-[11px] text-[#8a9891] sm:inline">Refreshes every 10 seconds</span>
            <button type="button" onClick={() => setRefreshID((value) => value + 1)} disabled={isRefreshing} className="flex size-9 items-center justify-center rounded-lg border border-[#e0e8e2] text-[#62766b] transition hover:border-[#b8d0c1] hover:text-[#167b62] disabled:opacity-50" aria-label="Refresh node status" title="Refresh node status">
              <Icon name="refresh" className={`size-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={onClose} className="flex size-9 items-center justify-center rounded-lg text-[#819088] transition hover:bg-[#f2f5f3] hover:text-[#30483a]" aria-label="Close storage nodes">
              <Icon name="close" className="size-4" />
            </button>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-7 sm:py-7">
          <div className="mx-auto max-w-5xl">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#81958a]"><Icon name="shield" className="size-3.5 text-[#39836a]" />Node health and placement</div>
                <h2 className="text-2xl font-semibold tracking-[-0.04em] text-[#1e3a2e] sm:text-[30px]">Cluster capacity</h2>
                <p className="mt-1 max-w-2xl text-sm leading-6 text-[#819087]">Nodes register through authenticated heartbeats. New chunk replicas are placed on distinct healthy nodes with enough reported free capacity.</p>
              </div>
            </div>

            {(nodeError || healthError) && (
              <div role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                {nodeError && <p>Node report: {nodeError}</p>}
                {healthError && <p className={nodeError ? 'mt-1' : ''}>Placement health: {healthError}</p>}
              </div>
            )}

            <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <SummaryCard label="Registered nodes" value={isLoading && nodes.length === 0 ? '…' : nodes.length.toLocaleString()} detail={`${healthyCount} reporting healthy`} tone="green" />
              <SummaryCard label="Reported capacity" value={formatBytes(totalCapacity)} detail="Across registered nodes" tone="blue" />
              <SummaryCard label="Storage used" value={formatBytes(totalUsed)} detail={totalCapacity ? `${Math.min(100, Math.round((totalUsed / totalCapacity) * 100))}% of reported capacity` : 'No capacity reported'} tone="sand" />
              <SummaryCard label="Under-replicated chunks" value={health ? health.under_replicated_chunks.toLocaleString() : '—'} detail={health ? health.status === 'ready' ? 'Placement health ready' : 'Placement health degraded' : 'Health summary unavailable'} tone={health?.status === 'degraded' ? 'rose' : health ? 'green' : 'sand'} />
            </div>

            <div className="mt-6 overflow-hidden rounded-2xl border border-[#e2eae4] bg-white shadow-[0_8px_28px_rgba(26,53,42,0.035)]">
              <div className="flex items-center justify-between border-b border-[#edf1ee] bg-[#fbfcfb] px-4 py-3 sm:px-5">
                <div>
                  <h3 className="text-sm font-semibold text-[#34483e]">Registered nodes</h3>
                  <p className="mt-1 text-[11px] text-[#91a098]">Heartbeat freshness threshold: 30 seconds</p>
                </div>
                <span className="text-xs tabular-nums text-[#8a9891]">{nodes.length} total</span>
              </div>

              {isLoading ? (
                <div className="divide-y divide-[#edf1ee]">{[0, 1, 2].map((item) => <div key={item} className="animate-pulse px-4 py-5 sm:px-5"><div className="h-3 w-40 rounded bg-[#edf2ee]" /><div className="mt-3 h-2 w-full rounded bg-[#f1f4f1]" /></div>)}</div>
              ) : nodes.length > 0 ? (
                <ul className="divide-y divide-[#edf1ee]">
                  {nodes.map((node) => <NodeCard key={node.id} node={node} />)}
                </ul>
              ) : (
                <div className="px-6 py-14 text-center">
                  <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-[#eef5ef] text-[#48856d]"><Icon name="database" className="size-5" /></span>
                  <h3 className="mt-4 text-sm font-semibold text-[#34483e]">No storage nodes registered</h3>
                  <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-[#8b9992]">Start the API and one or more storage-node services. Nodes appear after their first authenticated heartbeat.</p>
                </div>
              )}
            </div>

            <p className="mt-4 text-xs leading-5 text-[#84928c]">Placement chooses nodes with enough free space, preferring the most free capacity and using a stable per-chunk tie-break. It avoids placing a chunk twice on the same node. Background repair works to restore the configured replica count.</p>
          </div>
        </main>
      </section>
    </div>
  )
}

function NodeCard({ node }: { node: StorageNode }) {
  const usagePercent = Math.min(100, Math.max(0, Math.round((node.used_bytes / Math.max(1, node.capacity_bytes)) * 100)))
  const replicaCount = optionalCount(node.replica_count)
  const failedReplicaCount = optionalCount(node.failed_replica_count)
  const verificationDueCount = optionalCount(node.verification_due_count)
  const healthy = node.status === 'healthy'
  return (
    <li className="px-4 py-4 sm:px-5 sm:py-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className={`mt-0.5 size-2.5 shrink-0 rounded-full ${healthy ? 'bg-emerald-500' : 'bg-rose-500'}`} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="break-all text-sm font-semibold text-[#2b4035]">{node.name}</h4>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${healthy ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{node.status}</span>
            </div>
            <p className="mt-1 break-all font-mono text-[10px] text-[#8c9992]">{node.url}</p>
            <p className="mt-1 text-[11px] text-[#9aa69f]">ID {node.id} · Last heartbeat {formatHeartbeat(node.last_heartbeat)}</p>
          </div>
        </div>

        <div className="w-full lg:w-[280px]">
          <div className="flex justify-between gap-3 text-xs text-[#64766c]">
            <span className="font-semibold">{formatBytes(node.used_bytes)} used</span>
            <span>{formatBytes(node.capacity_bytes)} capacity</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#eaf0eb]">
            <div className={`h-full rounded-full transition-[width] ${usagePercent >= 90 ? 'bg-amber-500' : 'bg-[#24876b]'}`} style={{ width: `${usagePercent}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-[#97a39d]"><span>{usagePercent}% used</span><span>{formatBytes(Math.max(0, node.capacity_bytes - node.used_bytes))} free</span></div>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-[#edf1ee] bg-[#fbfcfb] px-3 py-2 lg:min-w-32">
          <Icon name="database" className="size-4 text-[#668173]" />
          <div>
            <p className="text-sm font-semibold tabular-nums text-[#40574a]">{replicaCount?.toLocaleString() ?? '—'} available</p>
            <p className={`text-[10px] ${failedReplicaCount !== null && failedReplicaCount > 0 ? 'text-rose-600' : 'text-[#8a9891]'}`}>{failedReplicaCount?.toLocaleString() ?? '—'} failed · {verificationDueCount?.toLocaleString() ?? '—'} checks due</p>
          </div>
        </div>
      </div>
    </li>
  )
}

function optionalCount(value: number | undefined): number | null {
  return value !== undefined && Number.isFinite(value) ? value : null
}

function SummaryCard({ label, value, detail, tone }: { label: string; value: string; detail: string; tone: 'green' | 'blue' | 'sand' | 'rose' }) {
  const tones = {
    green: 'bg-[#eaf4ed] text-[#39836a]',
    blue: 'bg-[#edf3f8] text-[#587d9a]',
    sand: 'bg-[#f6f1e7] text-[#9c8050]',
    rose: 'bg-rose-50 text-rose-600',
  }
  return (
    <div className="rounded-2xl border border-[#e2eae4] bg-white p-4">
      <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#87958d]">{label}</p>
      <p className="mt-2 text-xl font-semibold tracking-[-0.03em] text-[#244033]">{value}</p>
      <p className={`mt-1 inline-flex rounded-full px-2 py-1 text-[10px] font-medium ${tones[tone]}`}>{detail}</p>
    </div>
  )
}

function formatHeartbeat(value: string | null) {
  if (!value) return 'never'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'unknown'
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' }).format(date)
}
