import React, { useCallback, useMemo, useState } from 'react'

import { AppAuthContext, type AppAuthContextValue } from './AppAuthProvider'
import { AUTH0_CONFIG } from './config'

type LocalIdentity = 'player-a' | 'player-b'

interface LocalSession {
  accessToken: string
  subject: string
  name: string
  email: string
  identity: LocalIdentity
}

const STORAGE_KEY = 'nines.p16.local-auth-session'

function parseSession(value: unknown): LocalSession {
  if (!value || typeof value !== 'object') throw new Error('Invalid local authentication response')
  const session = value as Record<string, unknown>
  if (typeof session.accessToken !== 'string' || session.accessToken.length < 40 ||
      typeof session.subject !== 'string' || !session.subject.startsWith('local|p16-') ||
      typeof session.name !== 'string' || typeof session.email !== 'string' ||
      (session.identity !== 'player-a' && session.identity !== 'player-b')) {
    throw new Error('Invalid local authentication response')
  }
  return session as unknown as LocalSession
}

function restoreSession(): LocalSession | null {
  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY)
    return stored ? parseSession(JSON.parse(stored)) : null
  } catch {
    window.sessionStorage.removeItem(STORAGE_KEY)
    return null
  }
}

export const LocalAppAuthProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [session, setSession] = useState<LocalSession | null>(restoreSession)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const authenticate = useCallback(async (identity: LocalIdentity) => {
    setLoading(true)
    setError(null)
    try {
      const url = new URL(AUTH0_CONFIG.localAuthSessionUrl, window.location.origin)
      url.searchParams.set('identity', identity)
      const response = await fetch(url, { headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error('Local authentication is unavailable')
      const next = parseSession(await response.json())
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      setSession(next)
    } catch (cause) {
      setSession(null)
      window.sessionStorage.removeItem(STORAGE_KEY)
      setError(cause instanceof Error ? cause.message : 'Local authentication failed')
    } finally {
      setLoading(false)
    }
  }, [])

  const logout = useCallback(() => {
    window.sessionStorage.removeItem(STORAGE_KEY)
    setSession(null)
    setError(null)
  }, [])

  const value = useMemo<AppAuthContextValue>(() => ({
    isEnabled: true,
    isLoading: loading,
    auth0SessionIsAuthenticated: session !== null,
    sessionIdentityKey: session?.subject ?? null,
    hasConfirmedPlayer: session !== null,
    isPlayerVerificationLoading: false,
    authFlowError: error,
    playerVerificationError: null,
    isAuthenticated: session !== null,
    user: session ? { name: session.name, email: session.email } : null,
    player: null,
    getAccessToken: async () => session?.accessToken ?? null,
    login: () => authenticate('player-a'),
    signup: () => authenticate('player-a'),
    logout,
  }), [authenticate, error, loading, logout, session])

  return <AppAuthContext.Provider value={value}>
    <div data-testid="local-auth-controls" aria-label="Local browser authentication">
      <button type="button" onClick={() => void authenticate('player-a')}
        disabled={loading}>Use Player A</button>
      <button type="button" onClick={() => void authenticate('player-b')}
        disabled={loading}>Use Player B</button>
      {session ? <span data-testid="local-auth-subject">{session.subject}</span> : null}
      {error ? <span role="alert">{error}</span> : null}
    </div>
    {children}
  </AppAuthContext.Provider>
}
