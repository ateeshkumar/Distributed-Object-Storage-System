import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Icon } from '../../components/ui/Icon'
import type { Bucket, StoredObject } from '../../api/types'
import { errorMessage, formatBytes } from '../../utils/format'
import type { SavedMultipartUpload } from './sessions'
import { transferMultipartFile, type MultipartProgress } from './transfer'

const multipartThreshold = 16 * 1024 * 1024

interface MultipartUploadDialogProps {
  token: string
  bucket: Bucket
  initialKeyPrefix?: string
  existingSession?: SavedMultipartUpload
  onDirectUpload: (file: File, key: string, signal: AbortSignal) => Promise<StoredObject>
  onSession: (session: SavedMultipartUpload) => void
  onAbortSession: (session: SavedMultipartUpload) => Promise<void>
  onComplete: (object: StoredObject, uploadID?: string) => void
  onFailure: (error: unknown) => void
  onClose: () => void
}

export function MultipartUploadDialog({ token, bucket, initialKeyPrefix = '', existingSession, onDirectUpload, onSession, onAbortSession, onComplete, onFailure, onClose }: MultipartUploadDialogProps) {
  const [file, setFile] = useState<File | null>(null)
  const [key, setKey] = useState(existingSession?.key ?? initialKeyPrefix)
  const [useMultipart, setUseMultipart] = useState(Boolean(existingSession))
  const [activeSession, setActiveSession] = useState(existingSession)
  const [progress, setProgress] = useState<MultipartProgress | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const closeAfterPause = useRef(false)

  const session = activeSession ?? existingSession

  function selectFile(nextFile: File | undefined) {
    if (!nextFile) return
    setFile(nextFile)
    if (!session) setKey(`${initialKeyPrefix}${nextFile.name}`)
    setUseMultipart(Boolean(session) || nextFile.size >= multipartThreshold)
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!file) {
      setError('Choose the file to upload.')
      return
    }
    if (!key || new TextEncoder().encode(key).length > 1024 || key.includes('\0')) {
      setError('Object keys must contain 1–1024 UTF-8 bytes and cannot contain a null character.')
      return
    }
    if (session && (session.file_name !== file.name || session.file_size !== file.size || session.file_last_modified !== file.lastModified)) {
      setError('Choose the same file that started this upload session.')
      return
    }

    const abortController = new AbortController()
    controller.current = abortController
    setBusy(true)
    setProgress(null)
    let multipartID = session?.upload_id
    try {
      if (!useMultipart || file.size === 0) {
        const created = await onDirectUpload(file, key, abortController.signal)
        onComplete(created)
        return
      }

      const created = await transferMultipartFile({
        token,
        bucketID: bucket.id,
        key,
        file,
        existingSession: session,
        signal: abortController.signal,
        onSession: (saved) => {
          multipartID = saved.upload_id
          setActiveSession(saved)
          onSession(saved)
        },
        onProgress: setProgress,
      })
      onComplete(created, multipartID)
    } catch (uploadError) {
      if (uploadError instanceof DOMException && uploadError.name === 'AbortError') {
        setError('Upload paused. Completed parts are saved; reopen it from Resumable uploads to continue.')
        if (closeAfterPause.current) onClose()
      } else {
        onFailure(uploadError)
        setError(errorMessage(uploadError))
      }
    } finally {
      controller.current = null
      closeAfterPause.current = false
      setBusy(false)
    }
  }

  async function abortSavedSession() {
    if (!session) return
    setBusy(true)
    setError('')
    try {
      await onAbortSession(session)
      onClose()
    } catch (abortError) {
      onFailure(abortError)
      setError(errorMessage(abortError))
    } finally {
      setBusy(false)
    }
  }

  function pauseAndClose() {
    closeAfterPause.current = true
    controller.current?.abort()
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#102720]/55 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="upload-object-title" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); if (busy) pauseAndClose(); else onClose() } }} className="max-h-[min(92vh,760px)] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]"><Icon name="upload" className="size-5" /></div>
        <h2 id="upload-object-title" className="text-xl font-semibold tracking-[-0.03em] text-[#19372b]">{session ? 'Resume multipart upload' : 'Upload an object'}</h2>
        <p className="mt-1.5 text-sm leading-6 text-[#7d8c84]">
          {session ? 'Select the same file to continue. The server checks saved part checksums and uploads only missing or changed parts.' : 'Large files use resumable parts with SHA-256 checksums and automatic retries. Smaller files can use the regular upload path.'}
        </p>

        <form className="mt-6 space-y-4" onSubmit={(event) => void submit(event)}>
          <label className="block">
            <span className="mb-2 block text-xs font-semibold text-[#475b50]">File</span>
            <input type="file" onChange={(event) => selectFile(event.target.files?.[0])} disabled={busy || Boolean(session && file)} className="block w-full rounded-xl border border-[#dfe7e1] bg-[#fbfcfb] px-3 py-2.5 text-sm text-[#607168] file:mr-3 file:rounded-lg file:border-0 file:bg-[#e8f3eb] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#27765d] disabled:opacity-60" />
            {file && <span className="mt-2 block break-all text-xs text-[#839189]">{file.name} · {formatBytes(file.size)}</span>}
            {session && !file && <span className="mt-2 block text-xs text-[#839189]">Expected: {session.file_name} · {formatBytes(session.file_size)}</span>}
          </label>

          <label className="block">
            <span className="mb-2 block text-xs font-semibold text-[#475b50]">Object key</span>
            <input value={key} onChange={(event) => setKey(event.target.value)} disabled={busy || Boolean(session)} required maxLength={1024} placeholder="reports/annual-summary.pdf" className="h-11 w-full rounded-xl border border-[#dfe7e1] px-3.5 text-sm text-[#20362b] outline-none transition placeholder:text-[#aab5ae] focus:border-[#69a68c] focus:ring-4 focus:ring-[#198567]/10 disabled:bg-[#f5f7f5]" />
            <span className="mt-1.5 block text-[11px] text-[#97a39d]">Keys are case-sensitive. Use “/” to organize objects into prefixes.</span>
          </label>

          {!session && file && file.size > 0 && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#e3ece5] bg-[#fbfdfb] p-3.5">
              <input type="checkbox" checked={useMultipart} onChange={(event) => setUseMultipart(event.target.checked)} disabled={busy} className="mt-0.5 size-4 accent-[#167b62]" />
              <span><span className="block text-xs font-semibold text-[#40574a]">Use resumable multipart upload</span><span className="mt-1 block text-[11px] leading-5 text-[#87958d]">Recommended for large files. Parts retry automatically and can be resumed from this browser.</span></span>
            </label>
          )}

          {progress && (
            <div className="rounded-xl border border-[#dce8df] bg-[#fbfdfb] p-3.5" role="status" aria-live="polite">
              <div className="flex justify-between gap-3 text-xs font-medium text-[#63776b]">
                <span>{progress.phase === 'checking' ? 'Checking saved parts' : progress.phase === 'retrying' ? `Retrying part ${progress.currentPart} (attempt ${progress.attempt})` : progress.phase === 'completing' ? 'Verifying and completing upload' : `Uploading part ${progress.currentPart} of ${progress.totalParts}`}</span>
                <span className="shrink-0 tabular-nums">{formatBytes(progress.completedBytes)} / {formatBytes(progress.totalBytes)}</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#eaf0eb]"><div className="h-full rounded-full bg-[#24876b] transition-[width]" style={{ width: `${Math.min(100, (progress.completedBytes / Math.max(1, progress.totalBytes)) * 100)}%` }} /></div>
            </div>
          )}

          {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-5 text-rose-800">{error}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#edf1ee] pt-4">
            <div>
              {session && !busy && <button type="button" onClick={() => void abortSavedSession()} className="h-10 rounded-lg px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">Abort upload</button>}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={busy ? pauseAndClose : onClose} className="h-10 rounded-lg px-4 text-sm font-semibold text-[#718078] hover:bg-[#f4f7f4]">{busy ? 'Pause and close' : 'Cancel'}</button>
              <button type="submit" disabled={busy || !file} className="inline-flex h-10 min-w-32 items-center justify-center gap-2 rounded-lg bg-[#167b62] px-4 text-sm font-semibold text-white transition hover:bg-[#116b55] disabled:opacity-60">
                {busy ? <><span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />Uploading</> : session ? 'Resume upload' : useMultipart && file && file.size > 0 ? 'Start multipart' : 'Upload file'}
              </button>
            </div>
          </div>
        </form>
      </section>
    </div>
  )
}
