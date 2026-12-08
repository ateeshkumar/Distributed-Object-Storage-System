import { useEffect, useState } from 'react'
import { deletePasskey, finishPasskeyRegistration, getPasskeys, beginPasskeyRegistration } from '../../api/client'
import type { Passkey } from '../../api/types'
import { errorMessage } from '../../utils/format'
import { passkeysAvailable, serializePasskeyCredential, toCreationOptions } from '../auth/webauthn'
import { Icon } from '../../components/ui/Icon'

interface PasskeySettingsProps {
  token: string
  onClose: () => void
}

export function PasskeySettings({ token, onClose }: PasskeySettingsProps) {
  const [passkeys, setPasskeys] = useState<Passkey[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isWorking, setIsWorking] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function refreshPasskeys() {
    const result = await getPasskeys(token)
    setPasskeys(result.passkeys)
  }

  useEffect(() => {
    let active = true
    getPasskeys(token)
      .then(({ passkeys: result }) => { if (active) setPasskeys(result) })
      .catch((loadError: unknown) => { if (active) setError(errorMessage(loadError)) })
      .finally(() => { if (active) setIsLoading(false) })
    return () => { active = false }
  }, [token])

  async function addPasskey() {
    setError('')
    setNotice('')
    if (!passkeysAvailable()) {
      setError('Passkeys need a supported browser on localhost or a secure HTTPS connection.')
      return
    }
    setIsWorking(true)
    try {
      const { challenge_id, options } = await beginPasskeyRegistration(token, 'This device')
      const credential = await navigator.credentials.create({ publicKey: toCreationOptions(options) })
      if (!credential || !(credential instanceof PublicKeyCredential)) {
        throw new Error('The device did not create a passkey. Try again.')
      }
      await finishPasskeyRegistration(token, challenge_id, serializePasskeyCredential(credential))
      await refreshPasskeys()
      setNotice('Passkey added. You can use it the next time you sign in.')
    } catch (addError) {
      setError(errorMessage(addError))
    } finally {
      setIsWorking(false)
    }
  }

  async function removePasskey(passkey: Passkey) {
    setError('')
    setNotice('')
    setIsWorking(true)
    try {
      await deletePasskey(token, passkey.id)
      setPasskeys((current) => current.filter((item) => item.id !== passkey.id))
      setNotice('Passkey removed from this account.')
    } catch (removeError) {
      setError(errorMessage(removeError))
    } finally {
      setIsWorking(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#102720]/45 p-4 backdrop-blur-[3px]"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
      onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}
    >
      <section role="dialog" aria-modal="true" aria-labelledby="passkey-settings-title" className="w-full max-w-[480px] rounded-[22px] border border-white/70 bg-white p-6 shadow-[0_24px_90px_rgba(12,35,26,0.24)] sm:p-7">
        <div className="flex items-start gap-4">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#e7f3ec] text-[#167b62]">
            <Icon name="fingerprint" className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="passkey-settings-title" className="text-xl font-semibold tracking-[-0.03em] text-[#19372b]">Passkey sign-in</h2>
            <p className="mt-1.5 text-sm leading-6 text-[#7d8c84]">Use your device’s screen lock, Face ID, or Windows Hello to sign in.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-[#91a098] transition hover:bg-[#f1f5f2] hover:text-[#40584b]" aria-label="Close passkey settings">
            <Icon name="close" className="size-4" />
          </button>
        </div>

        <div className="mt-6 rounded-xl border border-[#dfeae2] bg-[#f8fbf9] p-4">
          <p className="text-xs font-semibold text-[#365447]">Biometric privacy</p>
          <p className="mt-1 text-xs leading-5 text-[#7d8c84]">Your face or fingerprint is checked by your device. ObjectStore stores only a public key and never receives biometric data.</p>
        </div>

        {(error || notice) && (
          <p role={error ? 'alert' : 'status'} className={`mt-4 rounded-lg border px-3 py-2.5 text-xs leading-5 ${error ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
            {error || notice}
          </p>
        )}

        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#465b50]">Your passkeys</h3>
            <span className="text-[11px] text-[#95a19a]">{passkeys.length} saved</span>
          </div>
          {isLoading ? (
            <p className="rounded-xl border border-[#e8ede9] px-4 py-5 text-center text-xs text-[#89978f]">Loading passkeys…</p>
          ) : passkeys.length > 0 ? (
            <ul className="divide-y divide-[#edf1ee] rounded-xl border border-[#e8ede9]">
              {passkeys.map((passkey) => (
                <li key={passkey.id} className="flex items-center gap-3 px-3.5 py-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#f0f5f1] text-[#648a74]">
                    <Icon name="fingerprint" className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-[#3b5146]">{passkey.name}</span>
                    <span className="mt-0.5 block text-[10px] text-[#96a29b]">
                      Added {new Date(passkey.created_at).toLocaleDateString()}
                      {passkey.last_used_at ? ` · Used ${new Date(passkey.last_used_at).toLocaleDateString()}` : ' · Not used yet'}
                    </span>
                  </span>
                  <button type="button" disabled={isWorking} onClick={() => removePasskey(passkey)} className="rounded-lg p-2 text-[#9a7777] transition hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50" title={`Remove ${passkey.name}`} aria-label={`Remove ${passkey.name}`}>
                    <Icon name="trash" className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-[#dfe7e1] px-4 py-5 text-center text-xs leading-5 text-[#89978f]">No passkeys yet. Add one on this device to enable biometric sign-in.</p>
          )}
        </div>

        <div className="mt-6 flex justify-end gap-2 border-t border-[#edf1ee] pt-4">
          <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 text-sm font-semibold text-[#697a71] transition hover:bg-[#f1f5f2]">Done</button>
          <button type="button" disabled={isWorking || isLoading} onClick={addPasskey} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#167b62] px-4 text-sm font-semibold text-white transition hover:bg-[#116b55] disabled:cursor-not-allowed disabled:opacity-50">
            {isWorking ? <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Icon name="plus" className="size-4" />}
            Add passkey
          </button>
        </div>
      </section>
    </div>
  )
}
