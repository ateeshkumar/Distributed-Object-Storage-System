import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Brand } from '../../components/layout/Brand'
import { Icon } from '../../components/ui/Icon'

type HTTPMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'OPTIONS' | 'HEAD'
type Endpoint = { method: HTTPMethod; path: string; access: string; summary: string }
type EndpointGroup = { id: string; title: string; description: string; endpoints: Endpoint[] }

const endpointGroups: EndpointGroup[] = [
  { id: 'account', title: 'Account and service', description: 'Account creation, sign-in, and service checks.', endpoints: [
    { method: 'POST', path: '/api/v1/auth/register', access: 'Public', summary: 'Create account; returns a one-hour bearer token.' },
    { method: 'POST', path: '/api/v1/auth/login', access: 'Public', summary: 'Sign in with email and password.' },
    { method: 'POST', path: '/api/v1/auth/passkeys/login/options', access: 'Public', summary: 'Start discoverable passkey sign-in.' },
    { method: 'POST', path: '/api/v1/auth/passkeys/login/{challengeID}', access: 'Public', summary: 'Verify the passkey and issue a bearer token.' },
    { method: 'GET', path: '/api/v1/health', access: 'Public', summary: 'API liveness check.' },
    { method: 'GET', path: '/api/v1/ready', access: 'Public', summary: 'Database readiness; returns 503 if unavailable.' },
  ] },
  { id: 'passkeys', title: 'Passkey management', description: 'Owner session required. Registration uses a two-request WebAuthn ceremony.', endpoints: [
    { method: 'GET', path: '/api/v1/auth/passkeys', access: 'Owner', summary: 'List the user’s passkeys.' },
    { method: 'POST', path: '/api/v1/auth/passkeys/register/options', access: 'Owner', summary: 'Create passkey registration options.' },
    { method: 'POST', path: '/api/v1/auth/passkeys/register/{challengeID}', access: 'Owner', summary: 'Verify and save a passkey.' },
    { method: 'DELETE', path: '/api/v1/auth/passkeys/{credentialID}', access: 'Owner', summary: 'Remove one passkey.' },
  ] },
  { id: 'buckets', title: 'Buckets and access', description: 'Create owner-scoped buckets and configure their read policy.', endpoints: [
    { method: 'GET', path: '/api/v1/buckets', access: 'Owner', summary: 'List the caller’s buckets.' },
    { method: 'POST', path: '/api/v1/buckets', access: 'Owner', summary: 'Create a bucket with a name and optional quota_bytes.' },
    { method: 'PUT', path: '/api/v1/buckets/{id}/access', access: 'Owner', summary: 'Set private, public, or protected mode and allowed origins.' },
    { method: 'POST', path: '/api/v1/buckets/{id}/access-tokens', access: 'Owner', summary: 'Issue a 30-day protected read token. Returned once.' },
    { method: 'DELETE', path: '/api/v1/buckets/{id}/access-tokens', access: 'Owner', summary: 'Revoke all protected read tokens for a bucket.' },
    { method: 'DELETE', path: '/api/v1/buckets/{id}', access: 'Owner', summary: 'Delete an owned bucket after its objects are removed.' },
  ] },
  { id: 'objects', title: 'Objects, versions, and shares', description: 'Owner or a correctly scoped app credential. Upload bodies are raw bytes, not multipart/form-data.', endpoints: [
    { method: 'POST', path: '/api/v1/buckets/{bucketID}/objects?key={key}', access: 'Owner / objects:write', summary: 'Upload bytes and create the next version for this key.' },
    { method: 'GET', path: '/api/v1/buckets/{bucketID}/objects', access: 'Owner / objects:list', summary: 'List latest keys; supports prefix, limit, and offset.' },
    { method: 'GET', path: '/api/v1/buckets/{bucketID}/objects/versions?key={key}', access: 'Owner / objects:list', summary: 'List versions for one key, newest first.' },
    { method: 'GET', path: '/api/v1/objects/{id}', access: 'Owner / objects:read', summary: 'Read metadata for one object version.' },
    { method: 'GET', path: '/api/v1/objects/{id}/download', access: 'Owner / objects:read', summary: 'Stream object bytes; supports one byte range.' },
    { method: 'DELETE', path: '/api/v1/objects/{id}', access: 'Owner / objects:delete', summary: 'Delete one version; deleting latest restores an earlier available version.' },
    { method: 'POST', path: '/api/v1/objects/{id}/shares', access: 'Owner', summary: 'Create a key-scoped share link on a public or protected bucket.' },
    { method: 'DELETE', path: '/api/v1/objects/{id}/shares', access: 'Owner', summary: 'Revoke all share links for the object key.' },
  ] },
  { id: 'public-reads', title: 'Public, protected, and shared reads', description: 'Read-only paths. Protected reads send X-Bucket-Token; share tokens grant access to one exact key.', endpoints: [
    { method: 'GET', path: '/api/v1/access/buckets/{bucketID}/objects', access: 'Public / bucket token', summary: 'List latest objects or read a key and optional version.' },
    { method: 'OPTIONS', path: '/api/v1/access/buckets/{bucketID}/objects', access: 'Browser preflight', summary: 'Check the bucket origin policy for browser reads.' },
    { method: 'GET', path: '/api/v1/shared/{token}?v={version}', access: 'Share token', summary: 'Stream a shared key’s latest or selected version.' },
    { method: 'OPTIONS', path: '/api/v1/shared/{token}', access: 'Browser preflight', summary: 'Check the origin policy for a share-link read.' },
  ] },
  { id: 'credentials', title: 'Application credentials', description: 'Owner-only management. Secrets are shown once and belong in a trusted server secret store.', endpoints: [
    { method: 'GET', path: '/api/v1/buckets/{id}/app-credentials', access: 'Owner', summary: 'List metadata and active limits; secrets are never returned.' },
    { method: 'POST', path: '/api/v1/buckets/{id}/app-credentials', access: 'Owner', summary: 'Create a one-bucket credential with actions and expiry.' },
    { method: 'POST', path: '/api/v1/buckets/{id}/app-credentials/{credentialID}/rotate', access: 'Owner', summary: 'Rotate an active credential; return the new secret once.' },
    { method: 'DELETE', path: '/api/v1/buckets/{id}/app-credentials/{credentialID}', access: 'Owner', summary: 'Revoke a credential immediately.' },
    { method: 'GET', path: '/api/v1/buckets/{id}/app-credential-events', access: 'Owner', summary: 'Read create, rotate, and revoke audit events.' },
  ] },
  { id: 'signed-transfers', title: 'Signed transfer URLs', description: 'A trusted backend issues short-lived URLs so browsers can move bytes without a long-lived secret.', endpoints: [
    { method: 'POST', path: '/api/v1/buckets/{bucketID}/transfer-urls/download', access: 'Owner / objects:read', summary: 'Issue a short-lived GET URL for a key and optional version.' },
    { method: 'POST', path: '/api/v1/buckets/{bucketID}/transfer-urls/upload', access: 'Owner / objects:write', summary: 'Issue a one-use PUT URL; optionally bind size, type, and SHA-256.' },
    { method: 'GET', path: '/api/v1/transfers/{token}', access: 'Signed URL', summary: 'Download the exact key/version bound to the URL.' },
    { method: 'PUT', path: '/api/v1/transfers/{token}', access: 'Signed URL', summary: 'Upload raw bytes to the bucket/key bound to the URL.' },
    { method: 'OPTIONS', path: '/api/v1/transfers/{token}', access: 'Browser preflight', summary: 'Validate the signed method and bucket origin policy.' },
  ] },
  { id: 'multipart', title: 'Multipart uploads', description: 'Owner or app credential with uploads:multipart. Parts are non-empty raw byte bodies.', endpoints: [
    { method: 'POST', path: '/api/v1/uploads', access: 'Owner / uploads:multipart', summary: 'Start a session for a bucket, key, and content type.' },
    { method: 'GET', path: '/api/v1/uploads/{id}', access: 'Owner / uploads:multipart', summary: 'Inspect state, expiry, completion ID, and uploaded parts.' },
    { method: 'PUT', path: '/api/v1/uploads/{id}/parts/{partNumber}', access: 'Owner / uploads:multipart', summary: 'Upload or replace a part; response includes SHA-256.' },
    { method: 'POST', path: '/api/v1/uploads/{id}/complete', access: 'Owner / uploads:multipart', summary: 'Validate part manifest and publish the completed object.' },
    { method: 'DELETE', path: '/api/v1/uploads/{id}', access: 'Owner / uploads:multipart', summary: 'Abort an open session.' },
  ] },
  { id: 'monitoring', title: 'Cluster monitoring', description: 'Authenticated operational endpoints for storage and replication health.', endpoints: [
    { method: 'GET', path: '/api/v1/nodes', access: 'Owner', summary: 'List node status, capacity, replicas, and heartbeats.' },
    { method: 'GET', path: '/api/v1/monitoring/health', access: 'Owner', summary: 'Read database, healthy-node, and under-replication summary.' },
  ] },
]

const endpointCount = endpointGroups.reduce((total, group) => total + group.endpoints.length, 0)
const operationalRoutes: Endpoint[] = [
  { method: 'GET', path: '/metrics', access: 'API operator', summary: 'Prometheus API service metrics.' },
  { method: 'POST', path: '/internal/v1/nodes/heartbeat', access: 'Internal token', summary: 'Receive authenticated storage-node heartbeats.' },
  { method: 'GET', path: '/healthz', access: 'Storage node', summary: 'Storage-node liveness check.' },
  { method: 'GET', path: '/metrics', access: 'Storage node', summary: 'Prometheus metrics for one storage node.' },
  { method: 'GET', path: '/internal/v1/stats', access: 'Internal token', summary: 'Read node statistics for the API service.' },
  { method: 'PUT', path: '/internal/v1/chunks/{checksum}', access: 'Internal token', summary: 'Write a verified content-addressed chunk.' },
  { method: 'POST', path: '/internal/v1/chunks/{checksum}/verify', access: 'Internal token', summary: 'Re-check a chunk against its checksum.' },
  { method: 'GET', path: '/internal/v1/chunks/{checksum}', access: 'Internal token', summary: 'Read chunk bytes for the API service.' },
  { method: 'HEAD', path: '/internal/v1/chunks/{checksum}', access: 'Internal token', summary: 'Check whether a chunk is present.' },
  { method: 'DELETE', path: '/internal/v1/chunks/{checksum}', access: 'Internal token', summary: 'Delete an unreferenced chunk.' },
]
const projectRouteCount = endpointCount + operationalRoutes.length
const sections = [
  ['intro', 'Introduction'], ['quickstart', 'First integration'], ['authentication', 'Authentication'],
  ['patterns', 'Implementation patterns'], ['api-reference', 'API reference'], ['objects', 'Objects and versions'],
  ['multipart-guide', 'Multipart uploads'], ['limits', 'Security and limits'], ['errors', 'Errors and retries'],
  ['operations', 'Deployment and operations'], ['extend', 'Extend ShardNest'],
] as const

function appBase() {
  const value = import.meta.env.BASE_URL
  return value.endsWith('/') ? value : `${value}/`
}

export function getDocsHref() {
  const { hostname, protocol, port } = window.location
  const portPart = port ? `:${port}` : ''
  if (hostname.startsWith('doc.')) return window.location.origin
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname.endsWith('.localhost')) return `${protocol}//doc.localhost${portPart}/?consoleHost=${encodeURIComponent(hostname)}`
  if (hostname.endsWith('.github.io') && appBase() !== '/') return `${window.location.origin}${appBase()}docs`
  return `${protocol}//doc.${hostname.replace(/^(?:www|app|console)\./, '')}${portPart}/?consoleHost=${encodeURIComponent(hostname)}`
}

export function getConsoleHref() {
  const { hostname, protocol, port } = window.location
  const consoleHost = hostname.startsWith('doc.') ? new URLSearchParams(window.location.search).get('consoleHost') || hostname.slice(4) : hostname
  return `${protocol}//${consoleHost}${port ? `:${port}` : ''}${appBase()}`
}

export function isDocsLocation() {
  const host = window.location.hostname.toLowerCase()
  const path = window.location.pathname.startsWith(appBase()) ? window.location.pathname.slice(appBase().length) : window.location.pathname.replace(/^\/+/, '')
  const route = path.replace(/^\/+|\/+$/g, '').toLowerCase()
  return host.startsWith('doc.') || route === 'docs' || route.startsWith('docs/')
}

function methodClass(method: HTTPMethod) {
  if (method === 'GET') return 'bg-emerald-50 text-emerald-800'
  if (method === 'POST') return 'bg-blue-50 text-blue-800'
  if (method === 'PUT') return 'bg-amber-50 text-amber-900'
  if (method === 'DELETE') return 'bg-rose-50 text-rose-800'
  if (method === 'HEAD') return 'bg-slate-100 text-slate-700'
  return 'bg-violet-50 text-violet-800'
}

export default function DocumentationPage() {
  const [query, setQuery] = useState('')
  useEffect(() => {
    const previousTitle = document.title
    document.title = 'ShardNest API Documentation'
    return () => { document.title = previousTitle }
  }, [])
  const needle = query.trim().toLowerCase()
  const groups = useMemo(() => endpointGroups.map((group) => ({ ...group, endpoints: needle ? group.endpoints.filter((item) => `${item.method} ${item.path} ${item.access} ${item.summary}`.toLowerCase().includes(needle)) : group.endpoints })).filter((group) => group.endpoints.length > 0), [needle])
  const shown = groups.reduce((total, group) => total + group.endpoints.length, 0)

  return (
    <div id="top" className="min-h-screen bg-[#f5f8f7] text-[#172321]">
      <header className="sticky top-0 z-30 border-b border-[#dfe8e6] bg-white/95 backdrop-blur">
        <div className="mx-auto flex min-h-[68px] max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-7 lg:px-10">
          <a href={getConsoleHref()} aria-label="ShardNest home"><Brand /></a>
          <div className="hidden items-center gap-2 text-xs text-[#7b8988] sm:flex"><span>Developer docs</span><span className="text-[#c3cfcc]">/</span><span className="font-mono text-[#445957]">API v1</span></div>
          <a href={getConsoleHref()} className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#dbe5e2] bg-white px-3 text-xs font-semibold text-[#3c5b56] hover:border-[#9dc7bb] hover:text-[#13776b]"><Icon name="arrow-left" className="size-3.5" /> Console</a>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1440px] gap-8 px-4 py-6 sm:px-7 lg:grid-cols-[220px_minmax(0,1fr)] lg:px-10 lg:py-9">
        <aside className="lg:sticky lg:top-[92px] lg:h-[calc(100vh-116px)] lg:overflow-y-auto">
          <p className="px-3 text-[10px] font-bold uppercase tracking-[0.17em] text-[#91a09d]">On this page</p>
          <nav aria-label="Documentation sections" className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-1">
            {sections.map(([id, label]) => <a key={id} href={`#${id}`} className="rounded-lg px-3 py-2 text-xs font-medium text-[#647572] hover:bg-white hover:text-[#147a6d]">{label}</a>)}
          </nav>
          <div className="mt-5 hidden rounded-xl border border-[#dfe8e5] bg-white p-3.5 lg:block"><p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#91a09d]">Docs host</p><code className="mt-2 block break-all font-mono text-[11px] text-[#28635b]">{new URL(getDocsHref()).host}</code><p className="mt-2 text-[10px] leading-4 text-[#8c9996]">Same-origin /docs is also available.</p></div>
        </aside>

        <main className="min-w-0">
          <section id="intro" className="scroll-mt-24 rounded-[24px] border border-[#d6e4df] bg-white p-5 shadow-[0_12px_38px_rgba(25,53,47,0.045)] sm:p-8">
            <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-[#e4f3ed] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#137b67]">Developer guide</span><span className="rounded-full border border-[#e2e9e7] px-2.5 py-1 font-mono text-[10px] text-[#72827f]">/api/v1</span></div>
            <h1 className="mt-5 max-w-4xl text-3xl font-semibold leading-tight tracking-[-0.05em] text-[#142b30] sm:text-[42px]">Build with ShardNest</h1>
            <p className="mt-3 max-w-3xl text-sm leading-7 text-[#657775] sm:text-base">A practical guide to account setup, bucket access, object transfers, credentials, and every documented API operation. Start with a trusted backend, then give browsers short-lived transfer URLs when they need to move bytes.</p>
            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              <Stat value={String(endpointCount)} label="Explicit v1 method/path operations" />
              <Stat value={String(projectRouteCount)} label="Route definitions across API + node service" />
              <Stat value="5" label="App-credential actions" />
            </div>
            <div className="mt-5 rounded-xl border border-[#f0d8a5] bg-[#fff9e9] px-4 py-3 text-xs leading-5 text-[#765a24]">ShardNest uses an S3-inspired object model but does not implement the AWS S3 wire protocol. Use this HTTP API directly; AWS SDK signing is not compatible.</div>
          </section>

          <section id="quickstart" className="scroll-mt-24 border-b border-[#dfe8e5] py-9">
            <SectionTitle eyebrow="01 / Start here" title="Create your first integration" text="The local Compose API is at http://localhost:28080. Set API_BASE_URL to the deployed API origin for production, and use HTTPS outside local development." />
            <div className="grid gap-3">
              <Step number="1" title="Create an owner account"><Code language="bash" lines={['export API_BASE_URL="http://localhost:28080"', 'curl -X POST "$API_BASE_URL/api/v1/auth/register" \\', '  -H "Content-Type: application/json" \\', '  -d \'{"email":"dev@example.com","password":"replace-with-a-strong-password"}\'']} /><p className="mt-2 text-[11px] leading-5 text-[#778683]">Use a password of 8–72 bytes. Save the returned access_token for owner-only setup calls; it expires after one hour.</p></Step>
              <Step number="2" title="Create a bucket"><Code language="bash" lines={['curl -X POST "$API_BASE_URL/api/v1/buckets" \\', '  -H "Authorization: Bearer $OWNER_TOKEN" \\', '  -H "Content-Type: application/json" \\', '  -d \'{"name":"app-assets","quota_bytes":10737418240}\'']} /><p className="mt-2 text-[11px] leading-5 text-[#778683]">Keep the returned bucket id. The bucket starts private; its quota is optional.</p></Step>
              <Step number="3" title="Issue a server-only application credential"><Code language="bash" lines={['curl -X POST "$API_BASE_URL/api/v1/buckets/$BUCKET_ID/app-credentials" \\', '  -H "Authorization: Bearer $OWNER_TOKEN" \\', '  -H "Content-Type: application/json" \\', '  -d \'{"name":"asset-service","actions":["objects:list","objects:read","objects:write"],"expires_in_days":90}\'']} /><p className="mt-2 text-[11px] leading-5 text-[#778683]">Copy the returned secret once and store it in a server secret manager. It is scoped to this bucket and these actions.</p></Step>
              <Step number="4" title="List and upload from your trusted backend"><Code language="bash" lines={['curl "$API_BASE_URL/api/v1/buckets/$BUCKET_ID/objects?prefix=images/&limit=50&offset=0" \\', '  -H "Authorization: Bearer $OBJECTSTORE_APP_CREDENTIAL" \\', '  -H "Accept: application/json"', '', 'curl -X POST "$API_BASE_URL/api/v1/buckets/$BUCKET_ID/objects?key=images%2Flogo.png" \\', '  -H "Authorization: Bearer $OBJECTSTORE_APP_CREDENTIAL" \\', '  -H "Content-Type: image/png" --data-binary @./logo.png']} /><p className="mt-2 text-[11px] leading-5 text-[#778683]">Upload request bodies are raw bytes. Uploading the same exact key creates a new version.</p></Step>
            </div>
          </section>

          <section id="authentication" className="scroll-mt-24 border-b border-[#dfe8e5] py-9">
            <SectionTitle eyebrow="02 / Identity" title="Choose the right credential" text="Credentials represent different callers. Do not put owner tokens or app credentials in a public browser bundle." />
            <div className="overflow-x-auto rounded-xl border border-[#dfe8e5] bg-white"><table className="w-full min-w-[720px] text-left text-xs"><thead className="bg-[#f6f9f7] text-[10px] uppercase tracking-[0.12em] text-[#84918e]"><tr><th className="px-4 py-3">Caller</th><th className="px-4 py-3">Credential</th><th className="px-4 py-3">Scope and use</th></tr></thead><tbody className="divide-y divide-[#edf1ef] text-[#586b67]"><AuthRow caller="Owner console / trusted service" credential="Authorization: Bearer <user token>" scope="All owned buckets and management. One-hour lifetime." /><AuthRow caller="Trusted application backend" credential="Authorization: Bearer <os_app_...>" scope="One bucket and selected object/multipart actions. Expires, can be revoked, rate limited." /><AuthRow caller="Protected read client" credential="X-Bucket-Token: <token>" scope="Read-only access to one protected bucket. Expires after 30 days." /><AuthRow caller="Public reader" credential="None" scope="Read only when bucket mode is public." /><AuthRow caller="Share-link holder" credential="/api/v1/shared/{token}" scope="Read available versions of one exact key until revoked or policy changes." /></tbody></table></div>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <InfoCard title="Five app-credential actions"><ul className="space-y-1.5 text-[11px] leading-5 text-[#70807d]"><li><code>objects:list</code> — list latest keys and version history.</li><li><code>objects:read</code> — read metadata/bytes and issue download URLs.</li><li><code>objects:write</code> — upload objects and issue upload URLs.</li><li><code>objects:delete</code> — delete an object version.</li><li><code>uploads:multipart</code> — manage multipart sessions.</li></ul></InfoCard>
              <p className="rounded-xl border border-[#e4ebe8] bg-white p-4 text-[11px] leading-5 text-[#70807d] md:col-span-2">App credentials cannot be restricted to object-key prefixes. They also cannot manage buckets, access policy, protected tokens, or share links.</p>
              <InfoCard title="Browser rule"><p className="text-[11px] leading-5 text-[#70807d]">Your backend checks the signed-in app user and key permissions, then requests a short-lived transfer URL. The browser receives only that URL, never the long-lived app credential.</p></InfoCard>
              <InfoCard title="Bucket policy changes"><p className="text-[11px] leading-5 text-[#70807d]">Private, public, and protected modes only control reads; writes and management remain owner-only. Changing access mode revokes existing protected read tokens and share links.</p></InfoCard>
            </div>
          </section>

          <section id="patterns" className="scroll-mt-24 border-b border-[#dfe8e5] py-9">
            <SectionTitle eyebrow="03 / Patterns" title="Implementation patterns" text="Use direct API calls for trusted server work. Use public/protected reads for browser data, and signed URLs for browser byte transfers." />
            <div className="grid gap-4 xl:grid-cols-2">
              <InfoCard title="Server-side object access"><ol className="space-y-2 text-[11px] leading-5 text-[#6e7e7b]"><li>1. Load API base, bucket ID, and app credential from server configuration.</li><li>2. Send the app credential in the Authorization header.</li><li>3. Encode keys with URLSearchParams; send uploads as raw bytes.</li><li>4. Check status and use returned version/checksum metadata.</li></ol></InfoCard>
              <InfoCard title="Browser upload or download"><ol className="space-y-2 text-[11px] leading-5 text-[#6e7e7b]"><li>1. Browser asks your backend for permission to transfer one key.</li><li>2. Backend validates user, bucket, key, size, and type.</li><li>3. Backend requests a signed URL using its app credential.</li><li>4. Browser sends bytes to that URL using its method and headers.</li></ol></InfoCard>
              <InfoCard title="Public or protected read"><p className="text-[11px] leading-5 text-[#6e7e7b]">Call <code>/api/v1/access/buckets/{'{bucketID}'}/objects</code>. Public buckets need no token. Protected buckets require <code>X-Bucket-Token</code>. Configure exact website origins for browser access rules.</p></InfoCard>
              <InfoCard title="Share one specific key"><p className="text-[11px] leading-5 text-[#6e7e7b]">An owner creates a share link for an object ID. The returned path reads that exact key. Add <code>?v=N</code> for a version. Treat the URL as a bearer secret and revoke it when no longer needed.</p></InfoCard>
            </div>
            <div className="mt-4 grid gap-3 xl:grid-cols-2">
              <InfoCard title="Backend requests a signed download"><Code language="json" lines={['POST /api/v1/buckets/{bucketID}/transfer-urls/download', '{ "key": "reports/report.pdf", "version": 2, "expires_in_seconds": 300 }']} /><p className="mt-2 text-[10px] leading-5 text-[#7a8985]">Returns 201 and a no-store response with url, method, expires_at, required headers, and single_use.</p></InfoCard>
              <InfoCard title="Browser sends the bytes"><Code language="TypeScript" lines={["const response = await fetch(signed.url, { method: signed.method, headers: signed.headers })", "if (!response.ok) throw new Error(`Download failed: ${response.status}`)", "const fileBytes = await response.arrayBuffer() // use a stream for large files"]} /><p className="mt-2 text-[10px] leading-5 text-[#7a8985]">The browser sends no owner token or app credential to the signed URL. Allow the exact origin in bucket settings.</p></InfoCard>
              <InfoCard title="Signed upload request"><Code language="json" lines={['POST /api/v1/buckets/{bucketID}/transfer-urls/upload', '{ "key": "reports/report.pdf", "size_bytes": 1234, "content_type": "application/pdf", "expires_in_seconds": 300 }']} /><p className="mt-2 text-[10px] leading-5 text-[#7a8985]">Use the returned method and headers with the file body. Upload URLs work once; request a fresh URL after a failed attempt.</p></InfoCard>
              <InfoCard title="Browser performs a signed upload"><Code language="TypeScript" lines={["const response = await fetch(signed.url, { method: signed.method, headers: signed.headers, body: file })", "if (!response.ok) throw new Error(`Upload failed: ${response.status}`)", "const object = await response.json()"]} /><p className="mt-2 text-[10px] leading-5 text-[#7a8985]">The trusted backend returns the signed details with Cache-Control: no-store, and the browser never receives the app secret.</p></InfoCard>
            </div>
          </section>

          <section id="api-reference" className="scroll-mt-24 border-b border-[#dfe8e5] py-9">
            <SectionTitle eyebrow="04 / Reference" title="Complete API reference" text={`${endpointCount} explicit method/path operations are registered under /api/v1. Prometheus metrics and the internal storage-node heartbeat are listed separately below.`} />
            <label className="relative mb-5 block max-w-xl"><span className="sr-only">Filter API endpoints</span><Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#91a09d]" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter by method, path, access, or description" className="h-10 w-full rounded-lg border border-[#dce6e2] bg-white pl-9 pr-3 text-xs text-[#29403d] outline-none focus:border-[#70ad9d] focus:ring-4 focus:ring-[#16816f]/10" /></label>
            <p className="mb-3 text-[10px] text-[#899794]">Showing {shown} of {endpointCount} operations</p>
            <div className="space-y-4">{groups.map((group) => <section key={group.id} className="overflow-hidden rounded-xl border border-[#dfe8e5] bg-white"><div className="border-b border-[#e9efec] bg-[#f9fbfa] px-4 py-3"><h3 className="text-xs font-semibold text-[#2c4240]">{group.title}<span className="ml-2 font-mono text-[10px] font-medium text-[#8c9a96]">{group.endpoints.length}</span></h3><p className="mt-1 text-[10px] leading-4 text-[#81908c]">{group.description}</p></div><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-[11px]"><thead><tr className="border-b border-[#edf1ef] text-[9px] uppercase tracking-[0.12em] text-[#9aa7a3]"><th className="px-3 py-2.5">Method</th><th className="px-3 py-2.5">Path</th><th className="px-3 py-2.5">Access</th><th className="px-3 py-2.5">What it does</th></tr></thead><tbody className="divide-y divide-[#f0f3f2]">{group.endpoints.map((endpoint) => <tr key={`${endpoint.method} ${endpoint.path}`} className="align-top hover:bg-[#fbfdfc]"><td className="px-3 py-3"><span className={`inline-flex min-w-14 justify-center rounded-md px-2 py-1 font-mono text-[9px] font-bold ${methodClass(endpoint.method)}`}>{endpoint.method}</span></td><td className="px-3 py-3"><code className="break-all font-mono text-[10px] leading-5 text-[#31504b]">{endpoint.path}</code></td><td className="px-3 py-3 text-[10px] leading-4 text-[#70807c]">{endpoint.access}</td><td className="px-3 py-3 leading-5 text-[#697975]">{endpoint.summary}</td></tr>)}</tbody></table></div></section>)}{groups.length === 0 && <p className="rounded-xl border border-[#dfe8e5] bg-white px-4 py-10 text-center text-xs text-[#7e8d89]">No endpoints match “{query}”.</p>}</div>
          </section>

          <section id="objects" className="scroll-mt-24 border-b border-[#dfe8e5] py-9">
            <SectionTitle eyebrow="05 / Data model" title="Keys, versions, ranges, and checksums" text="Keys are case-sensitive. Build query strings with URLSearchParams so slashes, spaces, question marks, fragments, and Unicode are encoded correctly." />
            <div className="grid gap-3 md:grid-cols-2"><InfoCard title="Versioning"><p className="text-[11px] leading-5 text-[#70807d]">Uploading the same bucket/key creates the next integer version, even if bytes match. Listings show the latest available version per key; history is newest first.</p></InfoCard><InfoCard title="Pagination"><p className="text-[11px] leading-5 text-[#70807d]">Defaults: limit=50, offset=0. Limit is 1–100; offset is 0–1,000,000. Invalid values use defaults. Prefix is a literal, case-sensitive starts-with filter.</p></InfoCard><InfoCard title="SHA-256"><p className="text-[11px] leading-5 text-[#70807d]">Metadata returns checksum_sha256. Downloads return X-Checksum-SHA256 and a quoted SHA-256 ETag. The checksum describes the full object, including range responses.</p></InfoCard><InfoCard title="Byte ranges"><p className="text-[11px] leading-5 text-[#70807d]">One Range header is supported. Satisfied ranges return 206 and Content-Range. Invalid/unsatisfied ranges return 416. Multiple ranges are not supported.</p></InfoCard></div>
            <div className="mt-4"><InfoCard title="Object metadata and list response"><Code language="json" lines={['{', '  "objects": [{', '    "id": "object-uuid", "key": "images/logo.png", "version": 2,', '    "size_bytes": 1234, "content_type": "image/png",', '    "checksum_sha256": "<64 lowercase hex characters>",', '    "created_at": "<RFC3339 timestamp>", "updated_at": "<RFC3339 timestamp>"', '  }], "limit": 50, "offset": 0, "has_more": false', '}']} /></InfoCard></div>
            <div className="mt-4"><Code language="TypeScript" lines={["const url = new URL(`/api/v1/buckets/${encodeURIComponent(bucketID)}/objects`, apiBaseURL)", "url.searchParams.set('key', objectKey)", "url.searchParams.set('v', '2') // optional selected version"]} /></div>
          </section>

          <section id="multipart-guide" className="scroll-mt-24 border-b border-[#dfe8e5] py-9">
            <SectionTitle eyebrow="06 / Large files" title="Multipart upload lifecycle" text="Use multipart for resumable large uploads. Session requests need an owner token or an app credential with uploads:multipart." />
            <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5"><Flow number="1" title="Initiate" path="POST /api/v1/uploads" text="Send bucket_id, key, content_type. Save upload_id and max_part_bytes." /><Flow number="2" title="Send parts" path="PUT .../parts/{partNumber}" text="Send non-empty raw chunks. Retrying the same number replaces that part." /><Flow number="3" title="Inspect" path="GET /api/v1/uploads/{id}" text="Read uploaded part numbers, sizes, checksums, state, and expiry." /><Flow number="4" title="Complete" path="POST .../{id}/complete" text="Send an optional ordered checksum manifest. Returns object metadata." /><Flow number="5" title="Abort" path="DELETE /api/v1/uploads/{id}" text="Abort an open session. Sessions expire after 24 hours." /></ol>
            <div className="mt-4 rounded-xl border border-[#f0d8a5] bg-[#fff9e9] p-4 text-[11px] leading-5 text-[#765a24]">The API does not issue signed URLs for multipart parts. Keep app credentials on your backend; proxy part calls through it, or use a signed direct PUT when the object fits.</div>
          </section>

          <section id="limits" className="scroll-mt-24 border-b border-[#dfe8e5] py-9">
            <SectionTitle eyebrow="07 / Guardrails" title="Security, CORS, and default limits" text="CORS controls browser access only. Authorization headers, bucket policy, and signed URL checks enforce access control." />
            <div className="overflow-x-auto rounded-xl border border-[#dfe8e5] bg-white"><table className="w-full min-w-[560px] text-left text-[11px]"><thead className="bg-[#f8faf9] text-[9px] uppercase tracking-[0.12em] text-[#8d9a97]"><tr><th className="px-4 py-3">Limit</th><th className="px-4 py-3">Default / rule</th></tr></thead><tbody className="divide-y divide-[#edf1ef] text-[#62736f]"><Limit name="Object size" value="10 GiB, direct and completed multipart objects." /><Limit name="Multipart part size" value="64 MiB maximum; each part must be non-empty." /><Limit name="Part numbers" value="1–10,000; consecutive from 1 at completion." /><Limit name="Object key" value="1,024 UTF-8 bytes maximum; non-empty; no NUL." /><Limit name="Bucket name" value="3–63 lowercase letters, digits, dots, or hyphens; alphanumeric first/last character." /><Limit name="Multipart session" value="24 hours." /><Limit name="Signed URL" value="300 seconds default; server max defaults to 900 seconds." /><Limit name="App credential" value="90-day default; 1–365 days; max 10 active per bucket by default." /><Limit name="App request rate" value="120/minute/credential by default; 429 includes Retry-After: 60." /><Limit name="CORS origins" value="Up to 50 exact HTTP/HTTPS origins; no path or wildcard." /></tbody></table></div>
            <div className="mt-4 grid gap-3 md:grid-cols-2"><InfoCard title="Keep secrets server-side"><p className="text-[11px] leading-5 text-[#70807d]">Never ship owner tokens, app credentials, or protected read tokens in VITE_ variables or public JavaScript. Treat share and signed transfer URLs as bearer secrets.</p></InfoCard><InfoCard title="Allow exact browser origins"><p className="text-[11px] leading-5 text-[#70807d]">Set allowed_origins with scheme and optional port, such as https://app.example.com. An empty list allows any browser origin. CORS does not block curl or server clients.</p></InfoCard></div>
          </section>

          <section id="errors" className="scroll-mt-24 border-b border-[#dfe8e5] py-9">
            <SectionTitle eyebrow="08 / Troubleshooting" title="Errors and retry behavior" text="JSON errors use {error: description}. Keep HTTP status in application logic and retry only operations safe to repeat." />
            <div className="overflow-x-auto rounded-xl border border-[#dfe8e5] bg-white"><table className="w-full min-w-[630px] text-left text-[11px]"><thead className="bg-[#f8faf9] text-[9px] uppercase tracking-[0.12em] text-[#8d9a97]"><tr><th className="px-4 py-3">Status</th><th className="px-4 py-3">Typical meaning</th></tr></thead><tbody className="divide-y divide-[#edf1ef] text-[#657571]"><Err status="400" meaning="Invalid JSON, UUID, key, version, part number, signed constraint, or completion manifest." /><Err status="401" meaning="Missing, invalid, expired, or revoked credentials." /><Err status="403" meaning="Missing app action, wrong bucket scope, signed request mismatch, or blocked browser origin." /><Err status="404" meaning="Missing/not-owned resource or private bucket read through public route." /><Err status="409" meaning="Duplicate name, precondition conflict, or invalid multipart state." /><Err status="410" meaning="Expired session/URL or consumed single-use upload URL." /><Err status="413" meaning="Object, part, or bucket quota exceeded." /><Err status="416" meaning="Invalid or unsatisfiable byte range." /><Err status="429" meaning="App-credential rate limit; respect Retry-After." /><Err status="500 / 503" meaning="Unexpected service failure / temporarily unavailable storage durability." /></tbody></table></div>
            <p className="mt-4 text-[11px] leading-5 text-[#71817d]">Creates, uploads, parts, and shares return 201. Reads, JSON updates, and multipart completion return 200. Deletes and aborts return 204.</p>
            <p className="mt-2 text-[11px] leading-5 text-[#71817d]">Retry safe reads and transient 503 responses with backoff. A signed PUT is one-use: obtain a fresh URL before retry. Avoid replaying direct uploads if the previous request may have succeeded.</p>
          </section>

          <section id="operations" className="scroll-mt-24 border-b border-[#dfe8e5] py-9">
            <SectionTitle eyebrow="09 / Run it" title="Deployment and operations" text="The API service has 45 explicit /api/v1 operations. GET /metrics and internal POST /internal/v1/nodes/heartbeat are extra API-service routes. Storage nodes expose a separate private chunk API." />
            <div className="grid gap-3 md:grid-cols-2"><InfoCard title="Local development"><p className="text-[11px] leading-5 text-[#70807d]">Run docker compose up --build -d. API: http://localhost:28080. Vite console: http://localhost:5173. Vite proxies /api using API_PORT.</p></InfoCard><InfoCard title="Signed URL deployment"><p className="text-[11px] leading-5 text-[#70807d]">Set PUBLIC_API_BASE_URL to an externally reachable HTTPS API origin or reverse-proxy prefix. Returned signed URLs must point to a host clients can reach.</p></InfoCard><InfoCard title="Monitoring"><p className="text-[11px] leading-5 text-[#70807d]">GET /api/v1/health checks liveness; /ready checks PostgreSQL; authenticated /api/v1/monitoring/health summarizes nodes and replicas; GET /metrics serves Prometheus data.</p></InfoCard><InfoCard title="Storage architecture"><p className="text-[11px] leading-5 text-[#70807d]">The Go API stores metadata in PostgreSQL and streams checksummed chunks to separate storage nodes. Replica placement, heartbeats, verification, and background repair support durability.</p></InfoCard></div>
            <div className="mt-4 overflow-hidden rounded-xl border border-[#dfe8e5] bg-white"><div className="border-b border-[#e9efec] bg-[#f9fbfa] px-4 py-3"><h3 className="text-xs font-semibold text-[#2c4240]">10 operational and storage-node operations</h3><p className="mt-1 text-[10px] leading-4 text-[#81908c]">These do not count toward the 45 versioned /api/v1 operations. Internal routes require the service token and are not for application clients. The eight node routes are defined once and run on each configured storage node.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-[11px]"><thead><tr className="border-b border-[#edf1ef] text-[9px] uppercase tracking-[0.12em] text-[#9aa7a3]"><th className="px-3 py-2.5">Method</th><th className="px-3 py-2.5">Path</th><th className="px-3 py-2.5">Access</th><th className="px-3 py-2.5">Purpose</th></tr></thead><tbody className="divide-y divide-[#f0f3f2]">{operationalRoutes.map((endpoint, index) => <tr key={`${endpoint.method} ${endpoint.path} ${index}`}><td className="px-3 py-2.5"><span className={`inline-flex min-w-14 justify-center rounded-md px-2 py-1 font-mono text-[9px] font-bold ${methodClass(endpoint.method)}`}>{endpoint.method}</span></td><td className="px-3 py-2.5"><code className="break-all font-mono text-[10px] text-[#31504b]">{endpoint.path}</code></td><td className="px-3 py-2.5 text-[10px] text-[#70807c]">{endpoint.access}</td><td className="px-3 py-2.5 text-[#697975]">{endpoint.summary}</td></tr>)}</tbody></table></div></div>
            <div className="mt-4 rounded-xl border border-[#dfe8e5] bg-white p-4"><p className="text-xs font-semibold text-[#2d4340]">Docs host</p><p className="mt-1 text-[11px] leading-5 text-[#70807c]">The console links to <code>doc.localhost</code> locally and <code>doc.&lt;domain&gt;</code> on a custom domain. Point that hostname to the same frontend service with DNS/reverse proxy. The same page is also served at same-origin <code>/docs</code>.</p></div>
          </section>

          <section id="extend" className="scroll-mt-24 py-9">
            <SectionTitle eyebrow="10 / Contribute" title="Extend ShardNest safely" text="When adding an operation, update the handler, authorization mapping, frontend client, API contract, and docs together." />
            <ol className="grid gap-3 rounded-xl border border-[#dfe8e5] bg-white p-4 text-[11px] leading-5 text-[#6a7b77] sm:grid-cols-2 sm:p-5"><li><b>1. Define the contract.</b> Method, path, auth, JSON shape, status, limits, and errors.</li><li><b>2. Implement backend.</b> Add a handler under Backend/internal and register it in the correct route group.</li><li><b>3. Enforce scope.</b> Map app-authorized operations to an explicit action and bucket/session scope.</li><li><b>4. Add frontend client.</b> Update src/api/types.ts and client.ts; use URLSearchParams and encodeURIComponent.</li><li><b>5. Document and verify.</b> Update contract and guide; cover success, auth, invalid input, and limits.</li><li><b>6. Preserve compatibility.</b> Add within v1 when possible. Breaking request/response/auth changes require a new API version.</li></ol>
          </section>
          <footer className="border-t border-[#dfe8e5] py-5 text-[10px] leading-5 text-[#91a09c]">ShardNest API documentation · v1 · <a className="font-semibold text-[#397e70] hover:underline" href={`${getConsoleHref()}API_DOC_TEMPLATE.md`}>Open the API documentation template</a></footer>
        </main>
      </div>
    </div>
  )
}

function Stat({ value, label }: { value: string; label: string }) { return <div className="rounded-xl border border-[#e2eae7] bg-[#f8fbf9] p-4"><p className="font-mono text-2xl font-semibold text-[#176f60]">{value}</p><p className="mt-1 text-[11px] text-[#758581]">{label}</p></div> }
function SectionTitle({ eyebrow, title, text }: { eyebrow: string; title: string; text: string }) { return <div className="mb-5"><p className="text-[10px] font-bold uppercase tracking-[0.17em] text-[#16816f]">{eyebrow}</p><h2 className="mt-1.5 text-xl font-semibold tracking-[-0.035em] text-[#172c30] sm:text-2xl">{title}</h2><p className="mt-2 max-w-3xl text-sm leading-6 text-[#6e7d7d]">{text}</p></div> }
function Code({ language, lines }: { language: string; lines: string[] }) { return <div className="overflow-hidden rounded-xl border border-[#223438] bg-[#111d21]"><div className="border-b border-white/[0.07] px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-[#88a29b]">{language}</div><pre className="overflow-x-auto px-3 py-3 text-[10px] leading-[1.8] text-[#d9e9e5] sm:px-4"><code>{lines.join('\n')}</code></pre></div> }
function Step({ number, title, children }: { number: string; title: string; children: ReactNode }) { return <article className="rounded-xl border border-[#dfe8e5] bg-white p-4"><div className="mb-3 flex items-center gap-2.5"><span className="flex size-6 items-center justify-center rounded-md bg-[#e3f2ec] font-mono text-[10px] font-bold text-[#167b67]">{number}</span><h3 className="text-xs font-semibold text-[#263d3d]">{title}</h3></div>{children}</article> }
function AuthRow({ caller, credential, scope }: { caller: string; credential: string; scope: string }) { return <tr className="align-top"><td className="px-4 py-3 font-semibold text-[#3d5450]">{caller}</td><td className="px-4 py-3"><code className="break-all font-mono text-[10px] text-[#28645b]">{credential}</code></td><td className="px-4 py-3 leading-5">{scope}</td></tr> }
function InfoCard({ title, children }: { title: string; children: ReactNode }) { return <article className="rounded-xl border border-[#dfe8e5] bg-white p-4"><h3 className="mb-2 text-xs font-semibold text-[#2e4541]">{title}</h3>{children}</article> }
function Flow({ number, title, path, text }: { number: string; title: string; path: string; text: string }) { return <li className="rounded-xl border border-[#dfe8e5] bg-white p-3"><span className="font-mono text-[9px] font-bold text-[#16816f]">STEP {number}</span><h3 className="mt-1 text-xs font-semibold text-[#2c4240]">{title}</h3><code className="mt-2 block break-all font-mono text-[9px] leading-4 text-[#347065]">{path}</code><p className="mt-2 text-[10px] leading-4 text-[#788784]">{text}</p></li> }
function Limit({ name, value }: { name: string; value: string }) { return <tr className="align-top"><td className="px-4 py-2.5 font-medium text-[#425854]">{name}</td><td className="px-4 py-2.5 leading-5">{value}</td></tr> }
function Err({ status, meaning }: { status: string; meaning: string }) { return <tr><td className="px-4 py-2.5 font-mono font-semibold text-[#3e5c56]">{status}</td><td className="px-4 py-2.5 leading-5">{meaning}</td></tr> }
