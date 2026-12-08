import { useState } from 'react'
import type { FormEvent } from 'react'
import { DialogShell } from '../../components/ui/DialogShell'
import { Icon } from '../../components/ui/Icon'

interface CreateFolderDialogProps {
  onClose: () => void
  onCreate: (name: string) => Promise<void>
}

export function CreateFolderDialog({ onClose, onCreate }: CreateFolderDialogProps) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const cleanName = name.trim()
    if (!cleanName || cleanName === '.' || cleanName === '..' || cleanName.includes('/') || cleanName.includes('\\') || cleanName.includes('\0')) {
      setError('Enter a folder name without slashes or path segments.')
      return
    }

    setError('')
    setIsSaving(true)
    try {
      await onCreate(cleanName)
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'The folder could not be created.')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <DialogShell onClose={onClose} labelledBy="create-folder-title">
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]"><Icon name="folder" className="size-5" /></div>
      <h2 id="create-folder-title" className="text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Create folder</h2>
      <p className="mt-1.5 text-sm leading-6 text-[#7d8c84]">Create a folder inside the current location.</p>
      <form className="mt-5 space-y-4" onSubmit={submit}>
        <label className="block">
          <span className="mb-2 block text-xs font-semibold text-[#475b50]">Folder name</span>
          <input autoFocus required maxLength={255} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. invoices-2026" className="h-11 w-full rounded-xl border border-[#dfe7e1] px-3.5 text-sm text-[#20362b] outline-none transition placeholder:text-[#aab5ae] focus:border-[#69a68c] focus:ring-4 focus:ring-[#198567]/10" />
          <span className="mt-1.5 block text-[11px] leading-5 text-[#97a39d]">Folders are stored as zero-byte marker objects; files keep their full object keys.</span>
        </label>
        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-800">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-[#edf1ee] pt-4">
          <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 text-sm font-semibold text-[#697a71] transition hover:bg-[#f1f5f2]">Cancel</button>
          <button type="submit" disabled={isSaving || !name.trim()} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#167b62] px-4 text-sm font-semibold text-white transition hover:bg-[#116b55] disabled:cursor-not-allowed disabled:opacity-50">
            {isSaving && <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
            Create folder
          </button>
        </div>
      </form>
    </DialogShell>
  )
}
