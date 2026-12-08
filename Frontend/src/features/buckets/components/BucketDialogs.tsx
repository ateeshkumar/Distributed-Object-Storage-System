import { useState } from 'react'
import type { FormEvent } from 'react'
import type { Bucket } from '../../../api/types'
import { Icon } from '../../../components/ui/Icon'
import { DialogShell } from '../../../components/ui/DialogShell'
import { errorMessage, isValidBucketName } from '../../../utils/format'

interface CreateBucketDialogProps {
  onClose: () => void
  onCreate: (input: { name: string; quota_bytes: number | null }) => Promise<void>
}

export function CreateBucketDialog({ onClose, onCreate }: CreateBucketDialogProps) {
  const [name, setName] = useState('')
  const [quotaGB, setQuotaGB] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const cleanName = name.trim()
  const nameIsValid = isValidBucketName(cleanName)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const quotaNumber = quotaGB === '' ? null : Number(quotaGB)
    const quotaBytes = quotaNumber === null ? null : Math.round(quotaNumber * 1024 ** 3)

    if (!nameIsValid) {
      setError('Use 3â€“63 lowercase letters, numbers, dots, or hyphens. Start and end with a letter or number.')
      return
    }
    if (quotaNumber !== null && (!Number.isFinite(quotaNumber) || quotaNumber < 0 || !Number.isSafeInteger(quotaBytes))) {
      setError('Enter a valid quota in GB, or leave it empty for no limit.')
      return
    }

    setIsSubmitting(true)
    try {
      await onCreate({ name: cleanName, quota_bytes: quotaBytes })
    } catch (submitError) {
      setError(errorMessage(submitError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <DialogShell onClose={onClose} labelledBy="create-bucket-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]">
        <Icon name="folder" className="size-5" />
      </div>
      <h2 id="create-bucket-title" className="text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Create a bucket</h2>
      <p className="mt-1.5 text-sm leading-6 text-[#7d8c84]">Give this private container a name and optional storage limit.</p>

      <form className="mt-6 space-y-4" onSubmit={submit}>
        <label className="block">
          <span className="mb-2 block text-xs font-semibold text-[#475b50]">Bucket name</span>
          <input
            autoFocus
            required
            minLength={3}
            maxLength={63}
            value={name}
            onChange={(event) => setName(event.target.value.toLowerCase().replace(/\s/g, '-'))}
            placeholder="e.g. product-images"
            className="h-11 w-full rounded-xl border border-[#dfe7e1] px-3.5 text-sm text-[#20362b] outline-none transition placeholder:text-[#aab5ae] focus:border-[#69a68c] focus:ring-4 focus:ring-[#198567]/10"
          />
          <span className="mt-1.5 block text-[11px] text-[#97a39d]">Lowercase letters, numbers, dots, and hyphens.</span>
        </label>

        <label className="block">
          <span className="mb-2 block text-xs font-semibold text-[#475b50]">Quota limit <span className="font-normal text-[#98a39d]">(optional)</span></span>
          <span className="relative block">
            <input
              type="number"
              min="0"
              step="0.1"
              value={quotaGB}
              onChange={(event) => setQuotaGB(event.target.value)}
              placeholder="No limit"
              className="h-11 w-full rounded-xl border border-[#dfe7e1] px-3.5 pr-14 text-sm text-[#20362b] outline-none transition placeholder:text-[#aab5ae] focus:border-[#69a68c] focus:ring-4 focus:ring-[#198567]/10"
            />
            <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-[#8d9b93]">GB</span>
          </span>
          <span className="mt-1.5 block text-[11px] text-[#97a39d]">Leave empty for an unlimited quota.</span>
        </label>

        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-800">{error}</p>}

        <div className="flex justify-end gap-2 border-t border-[#edf1ee] pt-4">
          <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 text-sm font-semibold text-[#697a71] transition hover:bg-[#f1f5f2]">Cancel</button>
          <button type="submit" disabled={isSubmitting || !nameIsValid} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#167b62] px-4 text-sm font-semibold text-white transition hover:bg-[#116b55] disabled:cursor-not-allowed disabled:opacity-50">
            {isSubmitting && <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
            Create bucket
          </button>
        </div>
      </form>
    </DialogShell>
  )
}

interface DeleteBucketDialogProps {
  bucket: Bucket
  onClose: () => void
  onDelete: (bucket: Bucket) => Promise<void>
}

export function DeleteBucketDialog({ bucket, onClose, onDelete }: DeleteBucketDialogProps) {
  const [error, setError] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)

  async function confirmDelete() {
    setError('')
    setIsDeleting(true)
    try {
      await onDelete(bucket)
    } catch (deleteError) {
      setError(errorMessage(deleteError))
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <DialogShell onClose={onClose} labelledBy="delete-bucket-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
        <Icon name="trash" className="size-5" />
      </div>
      <h2 id="delete-bucket-title" className="text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Delete this bucket?</h2>
      <p className="mt-2 text-sm leading-6 text-[#7d8c84]">
        <span className="font-semibold text-[#42594d]">{bucket.name}</span> will be removed from your workspace. The bucket must be empty before it can be deleted.
      </p>
      {error && <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-800">{error}</p>}
      <div className="mt-6 flex justify-end gap-2 border-t border-[#edf1ee] pt-4">
        <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 text-sm font-semibold text-[#697a71] transition hover:bg-[#f1f5f2]">Cancel</button>
        <button type="button" onClick={confirmDelete} disabled={isDeleting} className="inline-flex h-10 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50">
          {isDeleting && <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
          Delete bucket
        </button>
      </div>
    </DialogShell>
  )
}

