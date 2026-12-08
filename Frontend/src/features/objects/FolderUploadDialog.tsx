import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Icon } from '../../components/ui/Icon'
import type { Bucket, StoredObject } from '../../api/types'
import { errorMessage, formatBytes } from '../../utils/format'
import type { SavedMultipartUpload } from '../multipart/sessions'
import { transferMultipartFile, type MultipartProgress } from '../multipart/transfer'

const multipartThreshold = 16 * 1024 * 1024

interface FolderUploadDialogProps {
  token: string
  bucket: Bucket
  initialPrefix?: string
  savedSessions: SavedMultipartUpload[]
  onDirectUpload: (file: File, key: string, signal: AbortSignal) => Promise<StoredObject>
  onSession: (session: SavedMultipartUpload) => void
  onMultipartComplete: (uploadID: string) => void
  onFailure: (error: unknown) => void
  onFinished: (uploadedCount: number) => void
  onClose: (uploadedCount: number) => void
}

interface FolderFile {
  file: File
  relativePath: string
}

export function FolderUploadDialog({ token, bucket, initialPrefix = '', savedSessions, onDirectUpload, onSession, onMultipartComplete, onFailure, onFinished, onClose }: FolderUploadDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const [files, setFiles] = useState<FolderFile[]>([])
  const [prefix, setPrefix] = useState(initialPrefix)
  const [nextIndex, setNextIndex] = useState(0)
  const [uploadedCount, setUploadedCount] = useState(0)
  const [isUploading, setIsUploading] = useState(false)
  const [progress, setProgress] = useState<MultipartProgress | null>(null)
  const [currentPath, setCurrentPath] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    inputRef.current?.setAttribute('webkitdirectory', '')
    inputRef.current?.setAttribute('directory', '')
  }, [])

  const totalBytes = files.reduce((total, item) => total + item.file.size, 0)
  const uploadedBytes = files.slice(0, nextIndex).reduce((total, item) => total + item.file.size, 0)
  const progressBytes = Math.min(totalBytes, uploadedBytes + (progress?.completedBytes ?? 0))
  const progressPercent = totalBytes > 0 ? Math.round((progressBytes / totalBytes) * 100) : files.length ? Math.round((nextIndex / files.length) * 100) : 0
  const selectedFolder = files[0]?.relativePath.split('/')[0] ?? ''

  function selectFolder(list: FileList | null) {
    const nextFiles = Array.from(list ?? [])
      .map((file) => ({ file, relativePath: file.webkitRelativePath || file.name }))
      .sort((left, right) => left.relativePath.localeCompare(right.relativePath))
    setFiles(nextFiles)
    setPrefix(initialPrefix)
    setNextIndex(0)
    setUploadedCount(0)
    setProgress(null)
    setCurrentPath('')
    setError(nextFiles.length ? '' : 'The selected folder does not contain any files.')
  }

  function objectKey(relativePath: string) {
    const cleanPrefix = prefix.trim().replace(/^\/+|\/+$/g, '')
    return cleanPrefix ? `${cleanPrefix}/${relativePath}` : relativePath
  }

  function pause() {
    controllerRef.current?.abort()
  }

  async function uploadFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (files.length === 0) {
      setError('Choose a folder that contains at least one file.')
      return
    }
    const firstInvalid = files.find(({ relativePath }) => {
      const key = objectKey(relativePath)
      return !key || key.includes('\0') || new TextEncoder().encode(key).length > 1024
    })
    if (firstInvalid) {
      setError(`The object key for “${firstInvalid.relativePath}” must be 1–1024 UTF-8 bytes and cannot contain a null character.`)
      return
    }

    const controller = new AbortController()
    controllerRef.current = controller
    setIsUploading(true)
    let completed = uploadedCount
    try {
      for (let index = nextIndex; index < files.length; index++) {
        const item = files[index]
        const key = objectKey(item.relativePath)
        setCurrentPath(item.relativePath)
        setProgress(null)
        try {
          if (item.file.size >= multipartThreshold) {
            const existing = savedSessions.find((session) => session.bucket_id === bucket.id && session.key === key && session.file_name === item.file.name && session.file_size === item.file.size && session.file_last_modified === item.file.lastModified)
            let uploadID = existing?.upload_id
            await transferMultipartFile({
              token,
              bucketID: bucket.id,
              key,
              file: item.file,
              existingSession: existing,
              signal: controller.signal,
              onSession: (saved) => {
                uploadID = saved.upload_id
                onSession(saved)
              },
              onProgress: setProgress,
            })
            if (uploadID) onMultipartComplete(uploadID)
          } else {
            await onDirectUpload(item.file, key, controller.signal)
          }
        } catch (uploadError) {
          setNextIndex(index)
          if (isAbortError(uploadError)) {
            setError('Folder upload paused. Resume here to continue, or close and resume any saved large-file session from the Resumable uploads list.')
          } else {
            onFailure(uploadError)
            setError(`Upload stopped at “${item.relativePath}”: ${errorMessage(uploadError)}`)
          }
          return
        }
        completed++
        setUploadedCount(completed)
        setNextIndex(index + 1)
      }
      onFinished(completed)
    } finally {
      controllerRef.current = null
      setIsUploading(false)
    }
  }

  function closeDialog() {
    onClose(uploadedCount)
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#102720]/55 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget && !isUploading) closeDialog() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="folder-upload-title" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); if (isUploading) pause(); else closeDialog() } }} className="max-h-[min(92vh,780px)] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]"><Icon name="folder" className="size-5" /></div>
        <h2 id="folder-upload-title" className="text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Upload a folder</h2>
        <p className="mt-1.5 text-sm leading-6 text-[#7d8c84]">Each file is stored as an object using its folder-relative path. Files upload sequentially; large files use resumable multipart parts with checksums and retries.</p>

        <form className="mt-6 space-y-4" onSubmit={(event) => void uploadFolder(event)}>
          <input ref={inputRef} type="file" multiple className="hidden" onChange={(event) => { selectFolder(event.currentTarget.files); event.currentTarget.value = '' }} />
          <div className="flex flex-col gap-3 rounded-xl border border-dashed border-[#cdded2] bg-[#fbfdfb] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#475b50]">Folder selection</p>
              {files.length ? (
                <p className="mt-1 break-all text-xs text-[#839189]">{selectedFolder} · {files.length.toLocaleString()} files · {formatBytes(totalBytes)}</p>
              ) : <p className="mt-1 text-xs text-[#97a39d]">Choose a folder from your device. Nested paths are preserved.</p>}
            </div>
            <button type="button" disabled={isUploading} onClick={() => inputRef.current?.click()} className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-[#dce7df] bg-white px-3.5 text-xs font-semibold text-[#557263] transition hover:border-[#b8d0c1] hover:text-[#167b62] disabled:opacity-50">
              <Icon name="folder" className="size-4" /> Choose folder
            </button>
          </div>

          <label className="block">
            <span className="mb-2 block text-xs font-semibold text-[#475b50]">Optional object-key prefix</span>
            <input value={prefix} onChange={(event) => setPrefix(event.target.value)} disabled={isUploading} maxLength={1024} placeholder="archive/2026" className="h-11 w-full rounded-xl border border-[#dfe7e1] px-3.5 text-sm text-[#20362b] outline-none transition placeholder:text-[#aab5ae] focus:border-[#69a68c] focus:ring-4 focus:ring-[#198567]/10 disabled:bg-[#f5f7f5]" />
            <span className="mt-1.5 block text-[11px] text-[#97a39d]">For example, a file at “{selectedFolder || 'folder'}/notes/todo.txt” becomes “{prefix.trim() ? `${prefix.trim().replace(/^\/+|\/+$/g, '')}/` : ''}{selectedFolder || 'folder'}/notes/todo.txt”.</span>
          </label>

          {(isUploading || nextIndex > 0) && files.length > 0 && (
            <div className="rounded-xl border border-[#dce8df] bg-[#fbfdfb] p-3.5" role="status" aria-live="polite">
              <div className="flex flex-wrap justify-between gap-2 text-xs font-medium text-[#63776b]">
                <span>{isUploading ? `Uploading ${currentPath || 'folder'} (${Math.min(nextIndex + 1, files.length)} of ${files.length})` : `Paused after ${uploadedCount} of ${files.length} files`}</span>
                <span className="shrink-0 tabular-nums">{formatBytes(progressBytes)} / {formatBytes(totalBytes)}</span>
              </div>
              {progress && <p className="mt-1 text-[11px] text-[#87958d]">{progress.phase === 'completing' ? 'Verifying multipart file' : progress.phase === 'checking' ? `Checking saved part ${progress.currentPart} of ${progress.totalParts}` : `Part ${progress.currentPart} of ${progress.totalParts}${progress.phase === 'retrying' ? ` · retry ${progress.attempt}` : ''}`}</p>}
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#eaf0eb]"><div className="h-full rounded-full bg-[#24876b] transition-[width]" style={{ width: `${progressPercent}%` }} /></div>
            </div>
          )}

          {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-5 text-rose-800">{error}</p>}
          <div className="flex justify-end gap-2 border-t border-[#edf1ee] pt-4">
            <button type="button" onClick={isUploading ? pause : closeDialog} className="h-10 rounded-lg px-4 text-sm font-semibold text-[#718078] hover:bg-[#f4f7f4]">{isUploading ? 'Pause upload' : 'Close'}</button>
            <button type="submit" disabled={isUploading || files.length === 0 || nextIndex >= files.length} className="inline-flex h-10 min-w-32 items-center justify-center gap-2 rounded-lg bg-[#167b62] px-4 text-sm font-semibold text-white transition hover:bg-[#116b55] disabled:opacity-60">
              {isUploading ? <><span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />Uploading</> : nextIndex > 0 ? 'Continue upload' : 'Upload folder'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError'
}
