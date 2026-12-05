import { useState } from 'react'
import type { FormEvent } from 'react'
import { beginPasskeyLogin, finishPasskeyLogin, login, register } from '../../services/api'
import type { AuthSession } from '../../types/api'
import { Brand } from '../../components/layout/Brand'
import { DecorativeBucket } from '../../components/layout/DecorativeBucket'
import { Icon } from '../../components/ui/Icon'
import { errorMessage } from '../../utils/format'
import { passkeysAvailable, serializePasskeyCredential, toRequestOptions } from './webauthn'

type AuthMode = 'login' | 'register'

interface AuthScreenProps {
  onAuthenticated: (session: AuthSession) => void
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')
  const isRegister = mode === 'register'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')

    if (isRegister && new TextEncoder().encode(password).length > 72) {
      setError('Password must be 72 bytes or fewer.')
      return
    }

    setIsSubmitting(true)
    try {
      const nextSession = isRegister ? await register(email, password) : await login(email, password)
      onAuthenticated(nextSession)
    } catch (submitError) {
      setError(errorMessage(submitError))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function signInWithPasskey() {
    setError('')
    if (!passkeysAvailable()) {
      setError('Passkeys need a supported browser on localhost or a secure HTTPS connection.')
      return
    }

    setIsSubmitting(true)
    try {
      const { challenge_id, options } = await beginPasskeyLogin()
      const credential = await navigator.credentials.get({ publicKey: toRequestOptions(options) })
      if (!credential || !(credential instanceof PublicKeyCredential)) {
        throw new Error('The device did not return a passkey. Try again or sign in with your password.')
      }
      const nextSession = await finishPasskeyLogin(challenge_id, serializePasskeyCredential(credential))
      onAuthenticated(nextSession)
    } catch (passkeyError) {
      setError(errorMessage(passkeyError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="min-h-screen bg-[#fbfcfa] lg:grid lg:grid-cols-2">
      <section className="relative hidden min-h-screen overflow-hidden bg-[#102720] px-12 py-10 text-white lg:flex lg:flex-col xl:px-16">
        <div className="pointer-events-none absolute -left-40 top-12 size-[520px] rounded-full bg-[#167b62]/25 blur-[100px]" />
        <div className="pointer-events-none absolute -bottom-56 right-[-80px] size-[540px] rounded-full bg-[#b2d9ad]/10 blur-[100px]" />
        <div className="pointer-events-none absolute inset-0 opacity-[0.14] [background-image:linear-gradient(rgba(228,248,237,0.14)_1px,transparent_1px),linear-gradient(90deg,rgba(228,248,237,0.14)_1px,transparent_1px)] [background-size:48px_48px] [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" />

        <div className="relative z-10">
          <Brand light />
        </div>

        <div className="relative z-10 mx-auto my-auto w-full max-w-[540px] py-16">
          <div className="mb-6 flex w-fit items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[11px] font-medium text-emerald-50/75">
            <span className="size-1.5 rounded-full bg-emerald-300" />
            SIMPLE OBJECT STORAGE
          </div>
          <h1 className="max-w-xl text-[50px] font-semibold leading-[1.08] tracking-[-0.055em] text-white xl:text-[58px]">
            Keep every object in its place.
          </h1>
          <p className="mt-5 max-w-md text-base leading-7 text-emerald-50/65">
            Create a clear home for your files with private buckets and a storage workspace built to grow with you.
          </p>

          <div className="relative mt-12 rounded-[28px] border border-white/10 bg-[#17372d]/80 p-5 shadow-[0_30px_80px_rgba(0,0,0,0.22)] backdrop-blur sm:p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-white">Your storage, organized</p>
                <p className="mt-1 text-[11px] text-emerald-50/45">A private workspace for your data</p>
              </div>
              <span className="flex size-9 items-center justify-center rounded-xl bg-emerald-300/10 text-emerald-200">
                <Icon name="shield" className="size-[18px]" />
              </span>
            </div>
            <div className="mt-5 space-y-2.5" aria-hidden="true">
              <DecorativeBucket name="media-library" size="2.4 GB" progress="w-[72%]" />
              <DecorativeBucket name="project-archives" size="1.1 GB" progress="w-[44%]" />
              <DecorativeBucket name="backups" size="640 MB" progress="w-[28%]" />
            </div>
            <p className="mt-4 text-[10px] leading-4 text-emerald-50/35">
              Illustration only â€” object upload and usage tracking are coming next.
            </p>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between text-[11px] text-emerald-50/35">
          <span>ObjectStore</span>
          <span>Private by design</span>
        </div>
      </section>

      <section className="flex min-h-screen items-center justify-center px-5 py-10 sm:px-10 lg:px-12">
        <div className="w-full max-w-[420px]">
          <div className="mb-12 lg:hidden">
            <Brand />
          </div>
          <div className="mb-8 flex size-12 items-center justify-center rounded-2xl bg-[#e6f1eb] text-[#167b62]">
            <Icon name={isRegister ? 'spark' : 'lock'} className="size-5" />
          </div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#739184]">
            {isRegister ? 'Create your workspace' : 'Welcome back'}
          </p>
          <h2 className="mt-2 text-[32px] font-semibold tracking-[-0.045em] text-[#17342a]">
            {isRegister ? 'Start storing with care.' : 'Sign in to ObjectStore.'}
          </h2>
          <p className="mt-2 text-sm leading-6 text-[#7e8c85]">
            {isRegister ? 'Create an account to manage your private buckets.' : 'Enter your account details to open your storage workspace.'}
          </p>

          <div className="mt-8 grid grid-cols-2 rounded-xl bg-[#eef2ef] p-1">
            <button
              type="button"
              onClick={() => { setMode('login'); setError('') }}
              className={`rounded-lg px-3 py-2.5 text-sm font-semibold transition ${!isRegister ? 'bg-white text-[#244236] shadow-sm' : 'text-[#819089] hover:text-[#3c5548]'}`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError('') }}
              className={`rounded-lg px-3 py-2.5 text-sm font-semibold transition ${isRegister ? 'bg-white text-[#244236] shadow-sm' : 'text-[#819089] hover:text-[#3c5548]'}`}
            >
              Create account
            </button>
          </div>

          <form className="mt-6 space-y-4" onSubmit={submit}>
            <label className="block">
              <span className="mb-2 block text-xs font-semibold text-[#465b50]">Email address</span>
              <span className="relative block">
                <Icon name="mail" className="pointer-events-none absolute left-3.5 top-1/2 size-[17px] -translate-y-1/2 text-[#9aa8a0]" />
                <input
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  className="h-12 w-full rounded-xl border border-[#dfe7e1] bg-white pl-11 pr-4 text-sm text-[#20362b] outline-none transition placeholder:text-[#aab5ae] focus:border-[#69a68c] focus:ring-4 focus:ring-[#198567]/10"
                />
              </span>
            </label>

            <label className="block">
              <span className="mb-2 flex items-center justify-between text-xs font-semibold text-[#465b50]">
                Password
                {isRegister && <span className="font-normal text-[#96a29b]">8â€“72 bytes</span>}
              </span>
              <span className="relative block">
                <Icon name="lock" className="pointer-events-none absolute left-3.5 top-1/2 size-[17px] -translate-y-1/2 text-[#9aa8a0]" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isRegister ? 'new-password' : 'current-password'}
                  required
                  minLength={isRegister ? 8 : undefined}
                  maxLength={72}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={isRegister ? 'Create a password' : 'Enter your password'}
                  className="h-12 w-full rounded-xl border border-[#dfe7e1] bg-white pl-11 pr-12 text-sm text-[#20362b] outline-none transition placeholder:text-[#aab5ae] focus:border-[#69a68c] focus:ring-4 focus:ring-[#198567]/10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((visible) => !visible)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#99a69f] transition hover:text-[#436154] focus-visible:outline-2 focus-visible:outline-[#167b62]"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  <Icon name={showPassword ? 'eye-off' : 'eye'} className="size-[17px]" />
                </button>
              </span>
            </label>

            {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-800">{error}</p>}

            <button
              type="submit"
              disabled={isSubmitting}
              className="group mt-2 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#167b62] px-4 text-sm font-semibold text-white shadow-[0_6px_15px_rgba(22,123,98,0.18)] transition hover:bg-[#116b55] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#167b62]"
            >
              {isSubmitting ? <span className="size-4 animate-spin rounded-full border-2 border-white/35 border-t-white" /> : null}
              {isSubmitting ? (isRegister ? 'Creating accountâ€¦' : 'Signing inâ€¦') : (isRegister ? 'Create account' : 'Sign in')}
              {!isSubmitting && <Icon name="arrow-right" className="size-4 transition-transform group-hover:translate-x-0.5" />}
            </button>
          </form>

          {!isRegister && (
            <div className="mt-5">
              <div className="relative flex items-center justify-center">
                <span className="h-px w-full bg-[#e8ede9]" />
                <span className="absolute bg-[#fbfcfa] px-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#a0aaa4]">or</span>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={signInWithPasskey}
                className="mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#dfe7e1] bg-white px-4 text-sm font-semibold text-[#315044] transition hover:border-[#9ec4ad] hover:bg-[#f8fbf9] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#167b62]"
              >
                <Icon name="fingerprint" className="size-[18px] text-[#167b62]" />
                Use Face ID or a device passkey
              </button>
              <p className="mt-2 text-center text-[11px] leading-5 text-[#96a29b]">
                No email needed. Your device may ask for Face ID, Windows Hello, or its screen lock. Biometric data stays on your device.
              </p>
            </div>
          )}

          <div className="mt-7 flex items-center gap-2.5 border-t border-[#e8ede9] pt-5 text-[11px] leading-5 text-[#96a29b]">
            <Icon name="shield" className="size-4 shrink-0 text-[#6e9a84]" />
            Your password is stored as a one-way hash. Your buckets are scoped to your account.
          </div>
        </div>
      </section>
    </main>
  )
}

