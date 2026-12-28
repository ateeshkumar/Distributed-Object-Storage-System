import { useState } from 'react'
import { AuthScreen } from '../features/auth/AuthScreen'
import BucketsPage from '../pages/Buckets/BucketsPage'
import DocumentationPage, { isDocsLocation } from '../pages/Docs/DocumentationPage'
import type { AuthSession } from '../api/types'

const sessionKey = 'objectstore.session'

function readSession(): AuthSession | null {
  try {
    const stored = sessionStorage.getItem(sessionKey)
    if (!stored) return null
    const parsed = JSON.parse(stored) as AuthSession
    if (!parsed.access_token || !parsed.user?.email) return null
    return parsed
  } catch {
    return null
  }
}

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(readSession)

  if (isDocsLocation()) return <DocumentationPage />

  function acceptSession(nextSession: AuthSession) {
    sessionStorage.setItem(sessionKey, JSON.stringify(nextSession))
    setSession(nextSession)
  }

  function signOut() {
    sessionStorage.removeItem(sessionKey)
    setSession(null)
  }

  return session ? (
    <BucketsPage session={session} onSignOut={signOut} />
  ) : (
    <AuthScreen onAuthenticated={acceptSession} />
  )
}
