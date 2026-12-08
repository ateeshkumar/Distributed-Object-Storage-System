import { useEffect, useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Icon } from '../../components/ui/Icon'
import { FolderUploadDialog } from '../../features/objects/FolderUploadDialog'
import { CreateFolderDialog } from '../../features/objects/CreateFolderDialog'
import { MultipartUploadDialog } from '../../features/multipart/MultipartUploadDialog'
import { multipartStorageKey, readMultipartSessions, removeMultipartSession, upsertMultipartSession, writeMultipartSessions, type SavedMultipartUpload } from '../../features/multipart/sessions'
import { ChecksumValue } from '../../features/objects/ChecksumValue'
import { abortMultipartUpload, ApiError, buildObjectShareUrl, createObjectShare, createSignedTransferURL, deleteObject, downloadObject, getObjectMetadata, getObjects, getObjectVersions, revokeObjectShares, uploadObject } from '../../api/client'
import type { AuthSession, Bucket, ObjectPage, StoredObject } from '../../api/types'
import { errorMessage, expireSessionIfNeeded, formatBytes, formatDate } from '../../utils/format'

const pageSize = 50

type Notice = { tone: 'success' | 'error'; message: string } | null
type TransferProgress = { objectID: string; loaded: number; total: number | null }

interface ExplorerPageProps {
  bucket: Bucket
  session: AuthSession
  onClose: () => void
  onSignOut: () => void
}

export default function ExplorerPage({ bucket, session, onClose, onSignOut }: ExplorerPageProps) {
  const [page, setPage] = useState<ObjectPage | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [notice, setNotice] = useState<Notice>(null)
  const [prefixInput, setPrefixInput] = useState('')
  const [prefix, setPrefix] = useState('')
  const [folderPrefix, setFolderPrefix] = useState('')
  const [offset, setOffset] = useState(0)
  const [refreshID, setRefreshID] = useState(0)
  const [showUpload, setShowUpload] = useState(false)
  const [showFolderUpload, setShowFolderUpload] = useState(false)
  const [showCreateFolder, setShowCreateFolder] = useState(false)
  const [selectedObject, setSelectedObject] = useState<StoredObject | null>(null)
  const [versionsObject, setVersionsObject] = useState<StoredObject | null>(null)
  const [shareObject, setShareObject] = useState<StoredObject | null>(null)
  const [transferDialog, setTransferDialog] = useState<{ operation: 'download' | 'upload'; key?: string; version?: number } | null>(null)
  const [objectToDelete, setObjectToDelete] = useState<StoredObject | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const [deletingID, setDeletingID] = useState<string | null>(null)
  const [downloadProgress, setDownloadProgress] = useState<TransferProgress | null>(null)
  const [multipartSessions, setMultipartSessions] = useState<SavedMultipartUpload[]>([])
  const [resumeUpload, setResumeUpload] = useState<SavedMultipartUpload | undefined>()
  const multipartKey = multipartStorageKey(session.user.id, bucket.id)
  const objectQueryPrefix = `${folderPrefix}${prefix}`

  const folderNames = useMemo(() => {
    const names = new Set<string>()
    for (const object of page?.objects ?? []) {
      if (!object.key.startsWith(folderPrefix)) continue
      const relativeKey = object.key.slice(folderPrefix.length)
      if (!relativeKey) continue
      const slashIndex = relativeKey.indexOf('/')
      if (slashIndex >= 0) names.add(relativeKey.slice(0, slashIndex))
    }
    return [...names].sort((left, right) => left.localeCompare(right))
  }, [folderPrefix, page?.objects])

  const visibleObjects = useMemo(() => (page?.objects ?? []).filter((object) => {
    if (!object.key.startsWith(folderPrefix)) return false
    const relativeKey = object.key.slice(folderPrefix.length)
    return relativeKey.length > 0 && !relativeKey.includes('/') && !object.key.endsWith('/')
  }), [folderPrefix, page?.objects])

  const emptyFolderMarker = folderPrefix && !prefix && offset === 0 && page && !page.has_more && page.objects.length === 1 && page.objects[0].key === folderPrefix
    ? page.objects[0]
    : null

  useEffect(() => {
    setMultipartSessions(readMultipartSessions(multipartKey))
  }, [multipartKey])

  function updateMultipartSessions(next: SavedMultipartUpload[]) {
    setMultipartSessions(next)
    writeMultipartSessions(multipartKey, next)
  }

  function saveMultipartSession(saved: SavedMultipartUpload) {
    updateMultipartSessions(upsertMultipartSession(multipartSessions, saved))
  }

  function forgetMultipartSession(uploadID: string) {
    updateMultipartSessions(removeMultipartSession(multipartSessions, uploadID))
  }

  useEffect(() => {
    let active = true
    setIsLoading(true)
    getObjects(session.access_token, bucket.id, { limit: pageSize, offset, prefix: objectQueryPrefix })
      .then((result) => {
        if (!active) return
        if (result.objects.length === 0 && offset > 0) {
          setOffset(Math.max(0, offset - pageSize))
          return
        }
        setPage(result)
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

    return () => {
      active = false
    }
  }, [session.access_token, bucket.id, offset, objectQueryPrefix, refreshID, onSignOut])

  function handleRequestError(error: unknown) {
    expireSessionIfNeeded(error, onSignOut)
    if (!(error instanceof ApiError && error.status === 401)) {
      setNotice({ tone: 'error', message: errorMessage(error) })
    }
  }

  function submitPrefix(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPrefix(prefixInput)
    setOffset(0)
    setRefreshID((value) => value + 1)
  }

  function openFolder(name: string) {
    setFolderPrefix(`${folderPrefix}${name}/`)
    setPrefix('')
    setPrefixInput('')
    setOffset(0)
    setRefreshID((value) => value + 1)
  }

  function navigateToPrefix(nextPrefix: string) {
    setFolderPrefix(nextPrefix)
    setPrefix('')
    setPrefixInput('')
    setOffset(0)
    setRefreshID((value) => value + 1)
  }

  async function handleCreateFolder(name: string) {
    const key = `${folderPrefix}${name}/`
    if (key.includes('\0') || new TextEncoder().encode(key).length > 1024) {
      throw new Error('Folder path must be at most 1024 UTF-8 bytes and cannot contain a null character.')
    }
    try {
      const existing = await getObjects(session.access_token, bucket.id, { limit: 1, offset: 0, prefix: key })
      if (existing.objects.length) throw new Error('A folder with this name already exists.')
      const marker = new File([], name, { type: 'application/x-directory' })
      await uploadObject(session.access_token, bucket.id, key, marker)
      setShowCreateFolder(false)
      setPrefix('')
      setPrefixInput('')
      setOffset(0)
      setRefreshID((value) => value + 1)
      setNotice({ tone: 'success', message: `Created folder "${name}".` })
    } catch (error) {
      if (error instanceof ApiError) handleRequestError(error)
      throw error
    }
  }

  async function handleDirectUpload(file: File, key: string, signal: AbortSignal) {
    setNotice(null)
    try {
      return await uploadObject(session.access_token, bucket.id, key, file, signal)
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) handleRequestError(error)
      throw error
    }
  }

  function handleUploadComplete(created: StoredObject, uploadID?: string) {
    if (uploadID) forgetMultipartSession(uploadID)
    setShowUpload(false)
    setResumeUpload(undefined)
    setPrefix('')
    setPrefixInput('')
    setOffset(0)
    setRefreshID((value) => value + 1)
    setNotice({ tone: 'success', message: `Uploaded “${created.key}” as version ${created.version}. SHA-256: ${created.checksum_sha256}` })
  }

  function handleFolderUploadFinished(uploadedCount: number) {
    setShowFolderUpload(false)
    setPrefix('')
    setPrefixInput('')
    setOffset(0)
    setRefreshID((value) => value + 1)
    setNotice({ tone: 'success', message: `Uploaded ${uploadedCount.toLocaleString()} file${uploadedCount === 1 ? '' : 's'} from the selected folder.` })
  }

  function handleFolderUploadClosed(uploadedCount: number) {
    setShowFolderUpload(false)
    if (uploadedCount > 0) {
      setPrefix('')
      setPrefixInput('')
      setOffset(0)
      setRefreshID((value) => value + 1)
      setNotice({ tone: 'success', message: `Uploaded ${uploadedCount.toLocaleString()} file${uploadedCount === 1 ? '' : 's'} before closing the folder upload.` })
    }
  }

  async function handleAbortMultipart(saved: SavedMultipartUpload) {
    try {
      await abortMultipartUpload(session.access_token, saved.upload_id)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }
    forgetMultipartSession(saved.upload_id)
    if (resumeUpload?.upload_id === saved.upload_id) setResumeUpload(undefined)
    setNotice({ tone: 'success', message: `Aborted resumable upload for “${saved.key}”.` })
  }

  async function handleDelete() {
    if (!objectToDelete) return
    setDeletingID(objectToDelete.id)
    setDeleteError('')
    setNotice(null)
    try {
      await deleteObject(session.access_token, objectToDelete.id)
      setNotice({ tone: 'success', message: `Deleted “${objectToDelete.key}”.` })
      if (objectToDelete.key === folderPrefix && folderPrefix.endsWith('/')) {
        const parentPath = folderPrefix.slice(0, -1)
        const parentSeparator = parentPath.lastIndexOf('/')
        setFolderPrefix(parentSeparator >= 0 ? parentPath.slice(0, parentSeparator + 1) : '')
      }
      setObjectToDelete(null)
      setRefreshID((value) => value + 1)
    } catch (error) {
      expireSessionIfNeeded(error, onSignOut)
      if (!(error instanceof ApiError && error.status === 401)) setDeleteError(errorMessage(error))
    } finally {
      setDeletingID(null)
    }
  }

  async function handleDownload(object: StoredObject) {
    setDownloadProgress({ objectID: object.id, loaded: 0, total: object.size_bytes })
    setNotice(null)
    try {
      const filename = object.key.split('/').filter(Boolean).at(-1) || object.key || 'object-download'
      const result = await downloadObject(session.access_token, bucket.id, object.key, object.version, filename, ({ loaded, total }) => {
        setDownloadProgress({ objectID: object.id, loaded, total })
      })
      const mode = result.streamedToDisk ? 'streamed to disk' : 'saved with the browser fallback'
      setNotice({ tone: 'success', message: `Downloaded “${object.key}” (${mode}). SHA-256: ${result.checksum ?? object.checksum_sha256}` })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) handleRequestError(error)
    } finally {
      setDownloadProgress(null)
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-[#e1e9e3] bg-[#f4f7f5] shadow-[0_8px_28px_rgba(26,53,42,0.035)]">
      <section
        aria-labelledby="explorer-title"
        className="mx-auto flex min-h-[620px] w-full flex-col overflow-hidden"
      >
        <header className="flex flex-col gap-3 border-b border-[#e1e9e3] bg-white px-4 py-3 sm:min-h-[76px] sm:flex-row sm:items-center sm:justify-between sm:px-7 sm:py-0">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={onClose} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-[#63766c] transition hover:bg-[#f0f5f1] hover:text-[#183b2e]" aria-label="Back to buckets">
              <Icon name="arrow-left" className="size-4" />
            </button>
            <span className="hidden h-7 w-px bg-[#e6ece7] sm:block" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] text-[#91a098]">
                <span className="hidden sm:inline">Buckets</span>
                <span className="hidden sm:inline">/</span>
                <span className="truncate font-medium text-[#61746a]">{bucket.name}</span>
              </div>
              <h1 id="explorer-title" className="truncate text-base font-semibold tracking-[-0.02em] text-[#1d382c] sm:text-lg">Object explorer</h1>
            </div>
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2 sm:justify-start">
            <button
              type="button"
              onClick={() => setRefreshID((value) => value + 1)}
              disabled={isLoading}
              className="flex size-10 items-center justify-center rounded-xl border border-[#e0e8e2] bg-white text-[#62766b] transition hover:border-[#b8d0c1] hover:text-[#167b62] disabled:opacity-50"
              aria-label="Refresh objects"
              title="Refresh objects"
            >
              <Icon name="refresh" className={`size-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setShowCreateFolder(true)}
              title="Create a folder in this location"
              aria-label="Create folder"
              className="inline-flex size-10 items-center justify-center rounded-xl border border-[#e0e8e2] bg-white text-[#62766b] transition hover:border-[#b8d0c1] hover:text-[#167b62] sm:w-auto sm:gap-2 sm:px-3.5 sm:text-sm sm:font-semibold"
            >
              <Icon name="folder" className="size-4" />
              <span className="hidden sm:inline">Create folder</span>
            </button>
            <button
              type="button"
              onClick={() => setShowFolderUpload(true)}
              title="Upload folder"
              aria-label="Upload folder"
              className="inline-flex size-10 items-center justify-center rounded-xl border border-[#e0e8e2] bg-white text-[#62766b] transition hover:border-[#b8d0c1] hover:text-[#167b62] sm:w-auto sm:gap-2 sm:px-3.5 sm:text-sm sm:font-semibold"
            >
              <Icon name="folder" className="size-4" />
              <span className="hidden sm:inline">Upload folder</span>
            </button>
            <button
              type="button"
              onClick={() => setTransferDialog({ operation: 'upload' })}
              className="inline-flex size-10 items-center justify-center rounded-xl border border-[#e0e8e2] bg-white text-[#62766b] transition hover:border-[#b8d0c1] hover:text-[#167b62] sm:w-auto sm:gap-2 sm:px-3.5 sm:text-sm sm:font-semibold"
              title="Create a temporary transfer URL"
              aria-label="Create a temporary transfer URL"
            >
              <Icon name="link" className="size-4" />
              <span className="hidden sm:inline">Transfer URL</span>
            </button>
            <button
              type="button"
              onClick={() => { setResumeUpload(undefined); setShowUpload(true) }}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#167b62] px-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#116b55] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#167b62] sm:px-4"
            >
              <Icon name="upload" className="size-4" />
              <span className="hidden sm:inline">Upload object</span>
              <span className="sm:hidden">Upload</span>
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-7 sm:py-7">
          <div className="mx-auto max-w-[1280px]">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#81958a]">
                  <Icon name="folder" className="size-3.5 text-[#39836a]" />
                  Bucket objects
                </div>
                <h2 className="break-all text-2xl font-semibold tracking-[-0.04em] text-[#1e3a2e] sm:text-[30px]">Objects</h2>
                <p className="mt-1 text-sm text-[#819087]">Browse files and folders, inspect integrity metadata, and manage object versions.</p>
              </div>
              <div className="flex items-center gap-2 rounded-xl border border-[#e0e9e2] bg-white px-3.5 py-2.5 text-xs text-[#75867d]">
                <Icon name="shield" className="size-4 text-[#40866c]" />
                <span>Replicas are checksum-verified by storage nodes</span>
              </div>
            </div>

            <nav aria-label="Folder path" className="mt-5 flex flex-wrap items-center gap-1.5 text-xs">
              <button type="button" onClick={() => navigateToPrefix('')} className={`rounded-md px-2 py-1.5 font-semibold transition hover:bg-white hover:text-[#167b62] ${folderPrefix ? 'text-[#718078]' : 'bg-white text-[#315844]'}`}>{bucket.name}</button>
              {folderPrefix.split('/').filter(Boolean).map((segment, index, segments) => {
                const targetPrefix = `${segments.slice(0, index + 1).join('/')}/`
                const isCurrent = index === segments.length - 1
                return (
                  <span key={targetPrefix} className="inline-flex min-w-0 items-center gap-1.5">
                    <Icon name="arrow-right" className="size-3 shrink-0 text-[#a1b0a7]" />
                    <button type="button" onClick={() => navigateToPrefix(targetPrefix)} className={`max-w-48 truncate rounded-md px-2 py-1.5 font-semibold transition hover:bg-white hover:text-[#167b62] ${isCurrent ? 'bg-white text-[#315844]' : 'text-[#718078]'}`}>{segment}</button>
                  </span>
                )
              })}
            </nav>

            <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-[#e2eae4] bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4">
              <form onSubmit={submitPrefix} className="flex min-w-0 flex-1 gap-2">
                <label className="relative min-w-0 flex-1 sm:max-w-[440px]">
                  <span className="sr-only">Filter by object key prefix</span>
                  <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#9aa7a1]" />
                  <input
                    value={prefixInput}
                    onChange={(event) => setPrefixInput(event.target.value)}
                    placeholder="Filter by key prefix"
                    className="h-10 w-full rounded-xl border border-[#e0e8e2] bg-[#fcfdfc] pl-9 pr-3 text-sm text-[#293f34] outline-none transition placeholder:text-[#a1ada6] focus:border-[#75ad92] focus:ring-4 focus:ring-[#198567]/10"
                  />
                </label>
                <button type="submit" className="h-10 rounded-xl border border-[#dce7df] px-4 text-xs font-semibold text-[#557263] transition hover:bg-[#f4f8f5] hover:text-[#167b62]">Filter</button>
              </form>
              <div className="flex items-center justify-between gap-3 text-xs text-[#8a9891] sm:justify-end">
                <span>{page ? `${folderNames.length} folder${folderNames.length === 1 ? '' : 's'} and ${visibleObjects.length} file${visibleObjects.length === 1 ? '' : 's'} on this page` : 'Object listing'}</span>
                {prefix && <button type="button" onClick={() => { setPrefix(''); setPrefixInput(''); setOffset(0); }} className="font-semibold text-[#167b62] hover:text-[#105e4b]">Clear filter</button>}
              </div>
            </div>

            {multipartSessions.length > 0 && (
              <section aria-labelledby="resumable-uploads-title" className="mt-4 rounded-2xl border border-[#dce8df] bg-white p-4 sm:p-5">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h2 id="resumable-uploads-title" className="text-sm font-semibold text-[#314a3b]">Resumable uploads</h2>
                    <p className="mt-1 text-xs leading-5 text-[#87958d]">Upload sessions are saved in this browser. Select the original file to continue; uploaded parts are verified by checksum.</p>
                  </div>
                  <span className="text-[11px] text-[#91a098]">{multipartSessions.length} saved session{multipartSessions.length === 1 ? '' : 's'}</span>
                </div>
                <ul className="mt-3 divide-y divide-[#edf1ee]">
                  {multipartSessions.map((saved) => {
                    const expired = Date.parse(saved.expires_at) <= Date.now()
                    return (
                      <li key={saved.upload_id} className="flex flex-col gap-3 py-3 first:pt-1 last:pb-0 sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1">
                          <p className="break-all text-xs font-semibold text-[#40574a]">{saved.key}</p>
                          <p className="mt-1 break-all text-[11px] text-[#8a9891]">{saved.file_name} · {formatBytes(saved.file_size)} · {expired ? 'Session expired' : `Expires ${formatDate(saved.expires_at)}`}</p>
                        </div>
                        <div className="flex shrink-0 gap-2">
                          <button type="button" onClick={() => { setResumeUpload(saved); setShowUpload(true) }} className="h-9 rounded-lg bg-[#e8f3eb] px-3 text-xs font-semibold text-[#27765d] transition hover:bg-[#d9ecdf]">Resume</button>
                          <button type="button" onClick={() => void handleAbortMultipart(saved).catch(handleRequestError)} className="h-9 rounded-lg border border-[#e5eae6] px-3 text-xs font-semibold text-[#79877f] transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700">Abort</button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}

            {notice && (
              <div role={notice.tone === 'error' ? 'alert' : 'status'} className={`mt-4 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${notice.tone === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
                <Icon name={notice.tone === 'error' ? 'shield' : 'check'} className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 break-all">{notice.message}</span>
                <button type="button" className="ml-auto rounded p-0.5 opacity-60 hover:opacity-100" onClick={() => setNotice(null)} aria-label="Dismiss message">
                  <Icon name="close" className="size-4" />
                </button>
              </div>
            )}

            {downloadProgress && (
              <div className="mt-4 rounded-xl border border-[#dce8df] bg-white px-4 py-3" role="status" aria-live="polite">
                <div className="flex items-center justify-between gap-3 text-xs font-medium text-[#63776b]">
                  <span className="truncate">Streaming download</span>
                  <span className="shrink-0 tabular-nums">{formatBytes(downloadProgress.loaded)}{downloadProgress.total !== null ? ` / ${formatBytes(downloadProgress.total)}` : ''}</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#eaf0eb]">
                  <div className="h-full rounded-full bg-[#24876b] transition-[width]" style={{ width: downloadProgress.total ? `${Math.min(100, (downloadProgress.loaded / downloadProgress.total) * 100)}%` : '35%' }} />
                </div>
              </div>
            )}

            <div className="mt-5 overflow-hidden rounded-2xl border border-[#e2eae4] bg-white shadow-[0_8px_28px_rgba(26,53,42,0.035)]">
              <div className="hidden grid-cols-[minmax(220px,1.5fr)_minmax(150px,0.8fr)_110px_minmax(160px,1fr)_minmax(180px,auto)] gap-4 border-b border-[#edf1ee] bg-[#fbfcfb] px-5 py-3 text-[10px] font-bold uppercase tracking-[0.13em] text-[#98a49e] lg:grid xl:px-6">
                <span>Name</span><span>Type</span><span>Size</span><span>SHA-256 checksum</span><span className="text-right">Actions</span>
              </div>
              {isLoading ? (
                <ObjectLoading />
              ) : folderNames.length || visibleObjects.length ? (
                <div className="divide-y divide-[#edf1ee]">
                  {folderNames.map((name) => (
                    <FolderRow key={`${folderPrefix}${name}/`} name={name} onOpen={() => openFolder(name)} />
                  ))}
                  {visibleObjects.map((object) => (
                    <ObjectRow
                      key={object.id}
                      object={object}
                      displayKey={object.key.slice(folderPrefix.length)}
                      downloading={downloadProgress?.objectID === object.id}
                      deleting={deletingID === object.id}
                      onMetadata={() => setSelectedObject(object)}
                      onVersions={() => setVersionsObject(object)}
                      onShare={() => setShareObject(object)}
                      canShare={bucket.access_mode !== 'private'}
                      onTransfer={() => setTransferDialog({ operation: 'download', key: object.key, version: object.version })}
                      onDownload={() => void handleDownload(object)}
                      onDelete={() => { setDeleteError(''); setObjectToDelete(object) }}
                    />
                  ))}
                </div>
              ) : (
                <div className="px-6 py-16 text-center sm:py-20">
                  <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#eaf4ed] text-[#37866b]"><Icon name="file" className="size-6" /></span>
                  <h3 className="mt-4 text-sm font-semibold text-[#34483e]">{prefix ? 'No objects match this prefix' : folderPrefix ? 'This folder is empty' : 'This bucket is empty'}</h3>
                  <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-[#8b9992]">Upload files or create a folder to organize objects in this location.</p>
                  <button type="button" onClick={() => setShowCreateFolder(true)} className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg bg-[#e5f2ea] px-4 text-sm font-semibold text-[#167b62] transition hover:bg-[#d9ecdf]">
                    <Icon name="folder" className="size-4" /> Create a folder
                  </button>
                  <button type="button" onClick={() => { setResumeUpload(undefined); setShowUpload(true) }} className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg bg-[#e5f2ea] px-4 text-sm font-semibold text-[#167b62] transition hover:bg-[#d9ecdf]">
                    <Icon name="upload" className="size-4" /> Upload an object
                  </button>
                  <button type="button" onClick={() => setShowFolderUpload(true)} className="ml-2 mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-[#dce7df] bg-white px-4 text-sm font-semibold text-[#557263] transition hover:border-[#b8d0c1] hover:text-[#167b62]">
                    <Icon name="folder" className="size-4" /> Upload a folder
                  </button>
                  {emptyFolderMarker && <button type="button" onClick={() => { setDeleteError(''); setObjectToDelete(emptyFolderMarker) }} className="ml-2 mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-rose-200 bg-white px-4 text-sm font-semibold text-rose-700 transition hover:bg-rose-50"><Icon name="trash" className="size-4" /> Delete empty folder</button>}
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-col gap-3 text-xs text-[#8b9992] sm:flex-row sm:items-center sm:justify-between">
              <span>{page ? `Showing ${page.objects.length ? offset + 1 : 0}–${offset + page.objects.length}` : 'Object listing'}{prefix ? ` for prefix “${prefix}”` : ''}</span>
              <div className="flex items-center justify-between gap-2 sm:justify-end">
                <button type="button" disabled={offset === 0 || isLoading} onClick={() => setOffset((value) => Math.max(0, value - pageSize))} className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#dfe7e1] bg-white px-3 font-semibold text-[#62766b] transition hover:border-[#b8d0c1] disabled:cursor-not-allowed disabled:opacity-40">
                  <Icon name="arrow-left" className="size-3.5" /> Previous
                </button>
                <span className="px-2 tabular-nums">Page {Math.floor(offset / pageSize) + 1}</span>
                <button type="button" disabled={!page?.has_more || isLoading} onClick={() => setOffset((value) => value + pageSize)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#dfe7e1] bg-white px-3 font-semibold text-[#62766b] transition hover:border-[#b8d0c1] disabled:cursor-not-allowed disabled:opacity-40">
                  Next <Icon name="arrow-right" className="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {showCreateFolder && <CreateFolderDialog onClose={() => setShowCreateFolder(false)} onCreate={handleCreateFolder} />}
      {showUpload && <MultipartUploadDialog key={resumeUpload?.upload_id ?? 'new'} token={session.access_token} bucket={bucket} initialKeyPrefix={folderPrefix} existingSession={resumeUpload} onDirectUpload={handleDirectUpload} onSession={saveMultipartSession} onAbortSession={handleAbortMultipart} onComplete={handleUploadComplete} onFailure={handleRequestError} onClose={() => { setShowUpload(false); setResumeUpload(undefined) }} />}
      {showFolderUpload && <FolderUploadDialog token={session.access_token} bucket={bucket} initialPrefix={folderPrefix} savedSessions={multipartSessions} onDirectUpload={handleDirectUpload} onSession={saveMultipartSession} onMultipartComplete={forgetMultipartSession} onFailure={handleRequestError} onFinished={handleFolderUploadFinished} onClose={handleFolderUploadClosed} />}
      {selectedObject && <MetadataDialog token={session.access_token} object={selectedObject} onClose={() => setSelectedObject(null)} onUnauthorized={onSignOut} />}
      {versionsObject && <VersionHistoryDialog key={versionsObject.id} token={session.access_token} bucketID={bucket.id} object={versionsObject} canShare={bucket.access_mode !== 'private'} onClose={() => setVersionsObject(null)} onShare={(version) => { setVersionsObject(null); setShareObject(version) }} onUnauthorized={onSignOut} />}
      {shareObject && <ShareDialog key={shareObject.id} token={session.access_token} object={shareObject} onClose={() => setShareObject(null)} onUnauthorized={onSignOut} />}
      {transferDialog && <SignedTransferDialog key={`${transferDialog.operation}:${transferDialog.key ?? ''}:${transferDialog.version ?? ''}`} token={session.access_token} bucket={bucket} initial={transferDialog} onClose={() => setTransferDialog(null)} onUnauthorized={onSignOut} />}
      {objectToDelete && <DeleteObjectDialog object={objectToDelete} isDeleting={deletingID === objectToDelete.id} error={deleteError} onClose={() => setObjectToDelete(null)} onDelete={() => void handleDelete()} />}
    </div>
  )
}

function FolderRow({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <div className="grid gap-3 px-4 py-4 transition hover:bg-[#fbfdfb] sm:px-5 lg:grid-cols-[minmax(220px,1.5fr)_minmax(150px,0.8fr)_110px_minmax(160px,1fr)_minmax(180px,auto)] lg:items-center lg:gap-4 xl:px-6">
      <button type="button" onClick={onOpen} className="group flex min-w-0 items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#167b62]">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#eaf4ed] text-[#37866b]"><Icon name="folder" className="size-4" /></span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-[#2b4035] transition group-hover:text-[#167b62]">{name}</span>
          <span className="mt-1 block text-[11px] text-[#9aa69f]">Open folder</span>
        </span>
      </button>
      <div className="flex items-center justify-between gap-3 text-xs text-[#75867d] lg:block"><span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#a1aca6] lg:hidden">Type</span><span>Folder</span></div>
      <div className="flex items-center justify-between text-xs text-[#67786f] lg:block"><span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#a1aca6] lg:hidden">Size</span><span>--</span></div>
      <div className="hidden min-w-0 items-center text-xs text-[#9aa69f] lg:flex">Folder prefix</div>
      <div className="flex items-center justify-end border-t border-[#f0f3f0] pt-2 lg:border-0 lg:pt-0">
        <button type="button" onClick={onOpen} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold text-[#39836a] transition hover:bg-[#eef5ef] hover:text-[#167b62]">Open <Icon name="arrow-right" className="size-3.5" /></button>
      </div>
    </div>
  )
}

function ObjectRow({
  object,
  displayKey,
  downloading,
  deleting,
  onMetadata,
  onVersions,
  onShare,
  canShare,
  onTransfer,
  onDownload,
  onDelete,
}: {
  object: StoredObject
  displayKey: string
  downloading: boolean
  deleting: boolean
  onMetadata: () => void
  onVersions: () => void
  onShare: () => void
  canShare: boolean
  onTransfer: () => void
  onDownload: () => void
  onDelete: () => void
}) {
  return (
    <div className="grid gap-3 px-4 py-4 transition hover:bg-[#fbfdfb] sm:px-5 lg:grid-cols-[minmax(220px,1.5fr)_minmax(150px,0.8fr)_110px_minmax(160px,1fr)_minmax(180px,auto)] lg:items-center lg:gap-4 xl:px-6">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#eef5ef] text-[#48856d]"><Icon name="file" className="size-4" /></span>
        <div className="min-w-0">
          <button type="button" onClick={onMetadata} className="max-w-full break-all text-left text-sm font-semibold text-[#2b4035] hover:text-[#167b62]">{displayKey}</button>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#9aa69f]">
            <span>Updated {formatDateTime(object.updated_at)} · version {object.version}</span>
            <button type="button" onClick={onVersions} className="font-semibold text-[#39836a] hover:text-[#167b62]">History</button>
          </div>
          <p className="mt-1 break-all font-mono text-[10px] text-[#98a49d] lg:hidden">SHA-256 {object.checksum_sha256 || 'Unavailable'}</p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 text-xs text-[#75867d] lg:block">
        <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#a1aca6] lg:hidden">Type</span>
        <span className="truncate">{object.content_type || 'application/octet-stream'}</span>
      </div>
      <div className="flex items-center justify-between text-xs text-[#67786f] lg:block">
        <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#a1aca6] lg:hidden">Size</span>
        <span>{formatBytes(object.size_bytes)}</span>
      </div>
      <div className="hidden min-w-0 items-center gap-2 lg:flex">
        <ChecksumValue checksum={object.checksum_sha256} compact />
      </div>
      <div className="flex items-center justify-end gap-1 border-t border-[#f0f3f0] pt-2 lg:border-0 lg:pt-0">
        <button type="button" onClick={onMetadata} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold text-[#74867b] transition hover:bg-[#eef5ef] hover:text-[#167b62]" title="View object metadata">
          <Icon name="info" className="size-3.5" /><span className="lg:hidden xl:inline">Details</span>
        </button>
        {canShare && <button type="button" onClick={onShare} className="flex size-8 items-center justify-center rounded-lg text-[#74867b] transition hover:bg-[#eef5ef] hover:text-[#167b62]" title="Create a public read link" aria-label={`Share ${object.key}`}>
          <Icon name="share" className="size-4" />
        </button>}
        <button type="button" onClick={onTransfer} className="flex size-8 items-center justify-center rounded-lg text-[#74867b] transition hover:bg-[#eef5ef] hover:text-[#167b62]" title="Create a temporary download URL" aria-label={`Create temporary download URL for ${object.key}`}>
          <Icon name="link" className="size-4" />
        </button>
        <button type="button" onClick={onDownload} disabled={downloading} className="flex size-8 items-center justify-center rounded-lg text-[#74867b] transition hover:bg-[#eef5ef] hover:text-[#167b62] disabled:opacity-50" title={downloading ? 'Downloading object' : 'Download object'} aria-label={`Download ${object.key}`}>
          <Icon name="download" className={`size-4 ${downloading ? 'animate-bounce' : ''}`} />
        </button>
        <button type="button" onClick={onDelete} disabled={deleting} className="flex size-8 items-center justify-center rounded-lg text-[#9b9f99] transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50" title="Delete object" aria-label={`Delete ${object.key}`}>
          <Icon name="trash" className="size-4" />
        </button>
      </div>
    </div>
  )
}

function ObjectLoading() {
  return (
    <div aria-label="Loading objects" className="divide-y divide-[#edf1ee]">
      {[0, 1, 2, 3].map((item) => (
        <div key={item} className="flex items-center gap-3 px-5 py-5">
          <span className="size-9 animate-pulse rounded-xl bg-[#edf2ee]" />
          <span className="h-3 w-48 animate-pulse rounded bg-[#edf2ee]" />
          <span className="ml-auto hidden h-3 w-20 animate-pulse rounded bg-[#f1f4f1] sm:block" />
        </div>
      ))}
    </div>
  )
}

function VersionHistoryDialog({ token, bucketID, object, canShare, onClose, onShare, onUnauthorized }: { token: string; bucketID: string; object: StoredObject; canShare: boolean; onClose: () => void; onShare: (version: StoredObject) => void; onUnauthorized: () => void }) {
  const [versions, setVersions] = useState<StoredObject[]>([])
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [downloadError, setDownloadError] = useState('')
  const [downloadingID, setDownloadingID] = useState<string | null>(null)
  const limit = 50

  useEffect(() => {
    let active = true
    getObjectVersions(token, bucketID, object.key, { limit, offset: 0 })
      .then((result) => {
        if (!active) return
        setVersions(result.versions)
        setOffset(result.offset + result.versions.length)
        setHasMore(result.has_more)
      })
      .catch((requestError: unknown) => {
        if (!active) return
        if (requestError instanceof ApiError && requestError.status === 401) onUnauthorized()
        else setError(errorMessage(requestError))
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [token, bucketID, object.key, onUnauthorized])

  async function loadMore() {
    setLoadingMore(true)
    setError('')
    try {
      const result = await getObjectVersions(token, bucketID, object.key, { limit, offset })
      setVersions((current) => [...current, ...result.versions])
      setOffset(result.offset + result.versions.length)
      setHasMore(result.has_more)
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) onUnauthorized()
      else setError(errorMessage(requestError))
    } finally {
      setLoadingMore(false)
    }
  }

  async function downloadVersion(version: StoredObject) {
    setDownloadingID(version.id)
    setDownloadError('')
    try {
      const filename = version.key.split('/').filter(Boolean).at(-1) || version.key || 'object-download'
      await downloadObject(token, bucketID, version.key, version.version, filename, () => {})
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) onUnauthorized()
      else setDownloadError(errorMessage(requestError))
    } finally {
      setDownloadingID(null)
    }
  }

  return (
    <DialogFrame onClose={onClose} labelledBy="object-version-history-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]"><Icon name="file" className="size-5" /></div>
      <h2 id="object-version-history-title" className="break-all text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Version history</h2>
      <p className="mt-1 break-all text-sm text-[#7d8c84]">{object.key}</p>
      <p className="mt-3 rounded-lg bg-[#f3f8f4] px-3 py-2 text-xs leading-5 text-[#60766a]">Uploading this key again creates the next version, including when the file contents are unchanged. Older versions remain available here.</p>

      {loading ? <div className="mt-5 h-40 animate-pulse rounded-xl bg-[#f1f5f2]" /> : error && versions.length === 0 ? (
        <p role="alert" className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>
      ) : (
        <>
          <ul className="mt-5 max-h-[45vh] divide-y divide-[#edf1ee] overflow-y-auto rounded-xl border border-[#e6ece7]">
            {versions.map((version) => {
              const current = version.id === object.id
              return (
                <li key={version.id} className="flex items-center gap-3 px-3 py-3.5 sm:px-4">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#eef5ef] text-[11px] font-bold text-[#48856d]">v{version.version}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-semibold text-[#40574a]">Version {version.version}</p>
                      {current && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-700">Current</span>}
                    </div>
                    <p className="mt-1 text-[10px] text-[#8a9891]">{formatDateTime(version.created_at)} · {formatBytes(version.size_bytes)}</p>
                  </div>
                  <button type="button" onClick={() => void downloadVersion(version)} disabled={downloadingID === version.id} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-[#74867b] transition hover:bg-[#eef5ef] hover:text-[#167b62] disabled:opacity-50" title={`Download version ${version.version}`} aria-label={`Download version ${version.version}`}>
                    <Icon name="download" className={`size-4 ${downloadingID === version.id ? 'animate-bounce' : ''}`} />
                  </button>
                  {canShare && <button type="button" onClick={() => onShare(version)} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-[#74867b] transition hover:bg-[#eef5ef] hover:text-[#167b62]" title={`Share version ${version.version}`} aria-label={`Share version ${version.version}`}>
                    <Icon name="share" className="size-4" />
                  </button>}
                </li>
              )
            })}
          </ul>
          {error && <p role="alert" className="mt-3 text-xs text-rose-700">{error}</p>}
          {downloadError && <p role="alert" className="mt-3 text-xs text-rose-700">{downloadError}</p>}
          {hasMore && <button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="mt-3 h-9 rounded-lg border border-[#dce7df] px-3 text-xs font-semibold text-[#557263] hover:border-[#b8d0c1] disabled:opacity-50">{loadingMore ? 'Loading…' : 'Load older versions'}</button>}
          {!versions.length && <p className="mt-5 text-sm text-[#8b9992]">No available versions were found.</p>}
        </>
      )}

      <div className="mt-5 flex justify-end border-t border-[#edf1ee] pt-4">
        <button type="button" onClick={onClose} className="h-10 rounded-lg bg-[#f1f5f2] px-4 text-sm font-semibold text-[#536a5d] hover:bg-[#e8efea]">Close</button>
      </div>
    </DialogFrame>
  )
}

function SignedTransferDialog({ token, bucket, initial, onClose, onUnauthorized }: {
  token: string
  bucket: Bucket
  initial: { operation: 'download' | 'upload'; key?: string; version?: number }
  onClose: () => void
  onUnauthorized: () => void
}) {
  const [operation, setOperation] = useState<'download' | 'upload'>(initial.operation)
  const [key, setKey] = useState(initial.key ?? '')
  const [version, setVersion] = useState(initial.version ? String(initial.version) : '')
  const [expiresInSeconds, setExpiresInSeconds] = useState('300')
  const [sizeBytes, setSizeBytes] = useState('')
  const [contentType, setContentType] = useState('')
  const [checksum, setChecksum] = useState('')
  const [result, setResult] = useState<Awaited<ReturnType<typeof createSignedTransferURL>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setResult(null)
    setCopied(false)
    const expiry = Number(expiresInSeconds)
    if (!Number.isInteger(expiry) || expiry < 1 || expiry > 3600) {
      setError('Choose an expiry from 1 to 3600 seconds. The server may enforce a lower maximum.')
      return
    }
    const input: { key: string; version?: number; expires_in_seconds: number; size_bytes?: number; content_type?: string; checksum_sha256?: string } = {
      key: key.trim(),
      expires_in_seconds: expiry,
    }
    if (!input.key) {
      setError('Enter an object key.')
      return
    }
    if (operation === 'download' && version.trim()) {
      const parsedVersion = Number(version)
      if (!Number.isSafeInteger(parsedVersion) || parsedVersion < 1) {
        setError('Version must be a positive whole number.')
        return
      }
      input.version = parsedVersion
    }
    if (operation === 'upload') {
      if (sizeBytes.trim()) {
        const parsedSize = Number(sizeBytes)
        if (!Number.isSafeInteger(parsedSize) || parsedSize < 0) {
          setError('Size must be a non-negative whole number of bytes.')
          return
        }
        input.size_bytes = parsedSize
      }
      if (contentType.trim()) input.content_type = contentType.trim()
      if (checksum.trim()) {
        if (!/^[0-9a-f]{64}$/.test(checksum.trim())) {
          setError('SHA-256 must be 64 lowercase hexadecimal characters.')
          return
        }
        input.checksum_sha256 = checksum.trim()
      }
    }
    setBusy(true)
    try {
      const signed = await createSignedTransferURL(token, bucket.id, operation, input)
      setResult(signed)
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) onUnauthorized()
      else setError(errorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  async function copyURL() {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Clipboard access is unavailable. Select and copy the URL from the field.')
    }
  }

  function changeOperation(next: 'download' | 'upload') {
    setOperation(next)
    setResult(null)
    setError('')
  }

  return (
    <DialogFrame onClose={onClose} labelledBy="signed-transfer-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]"><Icon name="link" className="size-5" /></div>
      <h2 id="signed-transfer-title" className="text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Temporary transfer URL</h2>
      <p className="mt-1 text-sm text-[#7d8c84]">Create a short-lived URL for <span className="font-semibold">{bucket.name}</span>.</p>

      <div className="mt-5 grid grid-cols-2 gap-2 rounded-xl bg-[#f1f5f2] p-1">
        <button type="button" onClick={() => changeOperation('download')} aria-pressed={operation === 'download'} className={`h-9 rounded-lg text-xs font-semibold transition ${operation === 'download' ? 'bg-white text-[#167b62] shadow-sm' : 'text-[#75867d] hover:text-[#40574a]'}`}>Download (GET)</button>
        <button type="button" onClick={() => changeOperation('upload')} aria-pressed={operation === 'upload'} className={`h-9 rounded-lg text-xs font-semibold transition ${operation === 'upload' ? 'bg-white text-[#167b62] shadow-sm' : 'text-[#75867d] hover:text-[#40574a]'}`}>Upload (PUT)</button>
      </div>

      <form onSubmit={(event) => void submit(event)} className="mt-4 space-y-3">
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-[#52665b]">Object key</span>
          <input value={key} onChange={(event) => { setKey(event.target.value); setResult(null) }} maxLength={1024} required placeholder="reports/annual.pdf" className="h-10 w-full rounded-lg border border-[#dfe7e1] bg-white px-3 text-sm text-[#20362b] outline-none focus:border-[#69a68c]" />
        </label>

        {operation === 'download' ? (
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-[#52665b]">Version <span className="font-normal text-[#92a097]">(optional, latest if empty)</span></span>
            <input type="number" min="1" step="1" value={version} onChange={(event) => { setVersion(event.target.value); setResult(null) }} placeholder="Latest" className="h-10 w-full rounded-lg border border-[#dfe7e1] bg-white px-3 text-sm text-[#20362b] outline-none focus:border-[#69a68c]" />
          </label>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-[#52665b]">Exact size <span className="font-normal text-[#92a097]">(optional bytes)</span></span>
              <input type="number" min="0" step="1" value={sizeBytes} onChange={(event) => { setSizeBytes(event.target.value); setResult(null) }} placeholder="Any size up to server limit" className="h-10 w-full rounded-lg border border-[#dfe7e1] bg-white px-3 text-sm text-[#20362b] outline-none focus:border-[#69a68c]" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-[#52665b]">Content type <span className="font-normal text-[#92a097]">(optional)</span></span>
              <input value={contentType} onChange={(event) => { setContentType(event.target.value); setResult(null) }} placeholder="application/pdf" className="h-10 w-full rounded-lg border border-[#dfe7e1] bg-white px-3 text-sm text-[#20362b] outline-none focus:border-[#69a68c]" />
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-xs font-semibold text-[#52665b]">SHA-256 <span className="font-normal text-[#92a097]">(optional, 64 lowercase hex characters)</span></span>
              <input value={checksum} onChange={(event) => { setChecksum(event.target.value); setResult(null) }} maxLength={64} spellCheck={false} placeholder="e3b0c44298fc1c149afbf4c8996fb924..." className="h-10 w-full rounded-lg border border-[#dfe7e1] bg-white px-3 font-mono text-xs text-[#20362b] outline-none focus:border-[#69a68c]" />
            </label>
          </div>
        )}

        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-[#52665b]">Expires in seconds <span className="font-normal text-[#92a097]">(server maximum may be lower)</span></span>
          <input type="number" min="1" max="3600" step="1" value={expiresInSeconds} onChange={(event) => { setExpiresInSeconds(event.target.value); setResult(null) }} required className="h-10 w-full rounded-lg border border-[#dfe7e1] bg-white px-3 text-sm text-[#20362b] outline-none focus:border-[#69a68c]" />
        </label>

        <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-[11px] leading-5 text-amber-900">Anyone holding this URL can use it until it expires. Upload URLs work once; download URLs can be reused until expiry. Request a fresh URL after a failed upload. This is separate from persistent object share links.</p>
        <button type="submit" disabled={busy || !key.trim()} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#167b62] px-4 text-sm font-semibold text-white hover:bg-[#116b55] disabled:opacity-50">
          {busy && <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
          {busy ? 'Creating URL…' : `Create ${operation} URL`}
        </button>
      </form>

      {result && (
        <div className="mt-4 rounded-xl border border-[#dce8df] bg-[#f8fbf8] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#40574a]">{result.method} URL · expires {new Date(result.expires_at).toLocaleString()}</p>
            <span className="rounded-full bg-[#e7f3ec] px-2 py-1 text-[9px] font-bold uppercase tracking-wide text-[#167b62]">{result.single_use ? 'One use' : 'Reusable until expiry'}</span>
          </div>
          <input aria-label="Signed transfer URL" readOnly value={result.url} onFocus={(event) => event.currentTarget.select()} className="mt-2 h-10 w-full rounded-lg border border-[#dce7df] bg-white px-2.5 font-mono text-[10px] text-[#40574a]" />
          {Object.keys(result.headers).length > 0 && <p className="mt-2 break-all text-[10px] leading-4 text-[#74867b]">Required headers: {Object.entries(result.headers).map(([name, value]) => `${name}: ${value}`).join(' · ')}</p>}
          <button type="button" onClick={() => void copyURL()} className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#e5f2ea] px-3 text-[11px] font-semibold text-[#167b62] hover:bg-[#d9ecdf]"><Icon name={copied ? 'check' : 'copy'} className="size-3.5" />{copied ? 'Copied' : 'Copy URL'}</button>
        </div>
      )}

      {error && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-800">{error}</p>}
      <div className="mt-5 flex justify-end border-t border-[#edf1ee] pt-4">
        <button type="button" onClick={onClose} className="h-10 rounded-lg bg-[#f1f5f2] px-4 text-sm font-semibold text-[#536a5d] hover:bg-[#e8efea]">Close</button>
      </div>
    </DialogFrame>
  )
}

function ShareDialog({ token, object, onClose, onUnauthorized }: { token: string; object: StoredObject; onClose: () => void; onUnauthorized: () => void }) {
  const [shareUrl, setShareUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function createLink() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const share = await createObjectShare(token, object.id)
      setShareUrl(buildObjectShareUrl(share.share_path, object.version))
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) onUnauthorized()
      else setError(errorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Clipboard access is unavailable. Select and copy the link from the field.')
    }
  }

  async function disableLinks() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await revokeObjectShares(token, object.id)
      setShareUrl('')
      setNotice(result.revoked ? `Disabled ${result.revoked} share link${result.revoked === 1 ? '' : 's'}.` : 'There were no active share links to disable.')
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) onUnauthorized()
      else setError(errorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogFrame onClose={onClose} labelledBy="object-share-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]"><Icon name="share" className="size-5" /></div>
      <h2 id="object-share-title" className="break-all text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Share object version</h2>
      <p className="mt-1 break-all text-sm text-[#7d8c84]">{object.key} · version {object.version}</p>
      <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">Anyone with this link can read this key’s available versions without signing in. Set <code>?v=N</code> in the URL to select a version. Revoke links here to stop future access. A bucket access-mode change also revokes its existing share links.</p>

      {shareUrl ? (
        <div className="mt-5">
          <label htmlFor="object-share-url" className="text-xs font-semibold text-[#51675a]">Direct read URL</label>
          <input id="object-share-url" readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()} className="mt-2 h-11 w-full rounded-lg border border-[#dce7df] bg-[#fbfdfb] px-3 text-xs text-[#40574a] outline-none focus:border-[#7ba990]" />
          <button type="button" onClick={() => void copyLink()} className="mt-2 inline-flex h-9 items-center gap-2 rounded-lg bg-[#e5f2ea] px-3 text-xs font-semibold text-[#167b62] hover:bg-[#d9ecdf]"><Icon name={copied ? 'check' : 'copy'} className="size-3.5" />{copied ? 'Copied' : 'Copy link'}</button>
        </div>
      ) : (
        <button type="button" onClick={() => void createLink()} disabled={busy} className="mt-5 inline-flex h-10 items-center gap-2 rounded-lg bg-[#167b62] px-4 text-sm font-semibold text-white hover:bg-[#126a55] disabled:opacity-50">{busy ? 'Creating…' : 'Create read link'}</button>
      )}

      {notice && <p role="status" className="mt-3 text-xs text-emerald-700">{notice}</p>}
      {error && <p role="alert" className="mt-3 text-xs text-rose-700">{error}</p>}
      <div className="mt-6 flex flex-wrap justify-between gap-2 border-t border-[#edf1ee] pt-4">
        <button type="button" onClick={() => void disableLinks()} disabled={busy} className="h-10 rounded-lg px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">{busy ? 'Working…' : 'Disable all links'}</button>
        <button type="button" onClick={onClose} className="h-10 rounded-lg bg-[#f1f5f2] px-4 text-sm font-semibold text-[#536a5d] hover:bg-[#e8efea]">Close</button>
      </div>
    </DialogFrame>
  )
}

function MetadataDialog({ token, object, onClose, onUnauthorized }: { token: string; object: StoredObject; onClose: () => void; onUnauthorized: () => void }) {
  const [metadata, setMetadata] = useState<StoredObject | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    getObjectMetadata(token, object.id)
      .then((result) => { if (active) setMetadata(result) })
      .catch((requestError: unknown) => {
        if (!active) return
        if (requestError instanceof ApiError && requestError.status === 401) onUnauthorized()
        else setError(errorMessage(requestError))
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [token, object.id, onUnauthorized])

  return (
    <DialogFrame onClose={onClose} labelledBy="object-metadata-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]"><Icon name="info" className="size-5" /></div>
      <h2 id="object-metadata-title" className="break-all text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Object metadata</h2>
      <p className="mt-1 break-all text-sm text-[#7d8c84]">{object.key}</p>
      {loading ? <div className="mt-6 h-32 animate-pulse rounded-xl bg-[#f1f5f2]" /> : error && !metadata ? (
        <p role="alert" className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>
      ) : metadata ? (
        <dl className="mt-6 divide-y divide-[#edf1ee] rounded-xl border border-[#e6ece7] px-4">
          <MetadataField label="Object ID" value={metadata.id} mono />
          <MetadataField label="Object key" value={metadata.key} mono />
          <MetadataField label="Version" value={String(metadata.version)} />
          <MetadataField label="Size" value={formatBytes(metadata.size_bytes)} />
          <MetadataField label="Content type" value={metadata.content_type || 'application/octet-stream'} />
          <MetadataField label="Created" value={formatDateTime(metadata.created_at)} />
          <MetadataField label="Updated" value={formatDateTime(metadata.updated_at)} />
          <div className="py-3.5">
            <dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa69f]">SHA-256 checksum</dt>
            <dd className="mt-2 flex items-start gap-2">
              <ChecksumValue checksum={metadata.checksum_sha256} />
            </dd>
            <p className="mt-2 text-[11px] leading-5 text-[#93a098]">This digest is calculated by the storage API. Each stored chunk is independently checked against its SHA-256 digest when read.</p>
          </div>
        </dl>
      ) : null}
      {error && metadata && <p role="alert" className="mt-3 text-xs text-rose-700">{error}</p>}
      <div className="mt-5 flex justify-end border-t border-[#edf1ee] pt-4">
        <button type="button" onClick={onClose} className="h-10 rounded-lg bg-[#f1f5f2] px-4 text-sm font-semibold text-[#536a5d] hover:bg-[#e8efea]">Close</button>
      </div>
    </DialogFrame>
  )
}

function MetadataField({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-[115px_1fr] sm:gap-3">
      <dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa69f]">{label}</dt>
      <dd className={`break-all text-xs leading-5 text-[#52665a] ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  )
}

function DeleteObjectDialog({ object, isDeleting, error, onClose, onDelete }: { object: StoredObject; isDeleting: boolean; error: string; onClose: () => void; onDelete: () => void }) {
  return (
    <DialogFrame onClose={isDeleting ? undefined : onClose} labelledBy="delete-object-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-rose-50 text-rose-600"><Icon name="trash" className="size-5" /></div>
      <h2 id="delete-object-title" className="text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Delete this object?</h2>
      <p className="mt-2 break-all rounded-lg bg-[#f5f8f5] px-3 py-2 font-mono text-xs text-[#54685c]">{object.key}</p>
      <p className="mt-3 text-sm leading-6 text-[#7d8c84]">This removes version {object.version}. If an earlier version exists, it may become the current object.</p>
      {error && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}
      <div className="mt-6 flex justify-end gap-2 border-t border-[#edf1ee] pt-4">
        <button type="button" onClick={onClose} disabled={isDeleting} className="h-10 rounded-lg px-4 text-sm font-semibold text-[#718078] hover:bg-[#f4f7f4] disabled:opacity-50">Cancel</button>
        <button type="button" onClick={onDelete} disabled={isDeleting} className="inline-flex h-10 min-w-28 items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60">
          {isDeleting ? <><span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />Deleting</> : 'Delete object'}
        </button>
      </div>
    </DialogFrame>
  )
}

function DialogFrame({ children, onClose, labelledBy }: { children: ReactNode; onClose?: () => void; labelledBy: string }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#102720]/45 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }}>
      <section role="dialog" aria-modal="true" aria-labelledby={labelledBy} className="max-h-[min(92vh,820px)] w-full max-w-[520px] overflow-y-auto rounded-[24px] border border-white/60 bg-white p-5 shadow-2xl sm:p-7">
        {children}
      </section>
    </div>
  )
}

function formatDateTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return formatDate(value)
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

