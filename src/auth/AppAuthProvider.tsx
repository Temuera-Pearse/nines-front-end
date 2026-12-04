import React, { Suspense, createContext, useContext } from 'react'
import { AUTH0_CONFIG } from './config'

export interface NinesPlayerIdentity {
  userId: string
  authProvider: 'auth0' | 'local'
  email?: string
  displayName: string
  roles: string[]
}

export interface AppAuthUser {
  name: string
  email?: string
  avatarUrl?: string
  player?: NinesPlayerIdentity
}

export interface AppAuthContextValue {
  isEnabled: boolean
  isLoading: boolean
  auth0SessionIsAuthenticated: boolean
  /** Stable authenticated-subject key used to invalidate player-scoped data. */
  sessionIdentityKey: string | null
  hasConfirmedPlayer: boolean
  isPlayerVerificationLoading: boolean
  authFlowError: string | null
  playerVerificationError: string | null
  /** Compatibility alias for the Auth0 session. Player UI must use /v1/me state. */
  isAuthenticated: boolean
  user: AppAuthUser | null
  player: NinesPlayerIdentity | null
  getAccessToken: () => Promise<string | null>
  login: () => Promise<void>
  signup: () => Promise<void>
  logout: () => void
}

const noopAsync = async () => {}
const noop = () => {}

export const defaultContextValue: AppAuthContextValue = {
  isEnabled: AUTH0_CONFIG.isEnabled,
  isLoading: false,
  auth0SessionIsAuthenticated: false,
  sessionIdentityKey: null,
  hasConfirmedPlayer: false,
  isPlayerVerificationLoading: false,
  authFlowError: null,
  playerVerificationError: null,
  isAuthenticated: false,
  user: null,
  player: null,
  getAccessToken: async () => null,
  login: noopAsync,
  signup: noopAsync,
  logout: noop,
}

export const AppAuthContext =
  createContext<AppAuthContextValue>(defaultContextValue)

const EnabledAppAuthProvider = AUTH0_CONFIG.isEnabled && !AUTH0_CONFIG.localAuthEnabled
  ? React.lazy(() =>
      import('./Auth0AppAuthProvider').then((module) => ({
        default: module.Auth0AppAuthProvider,
      })),
    )
  : null

const LocalAppAuthProvider = AUTH0_CONFIG.isEnabled && AUTH0_CONFIG.localAuthEnabled
  ? React.lazy(() =>
      import('./LocalAppAuthProvider').then((module) => ({
        default: module.LocalAppAuthProvider,
      })),
    )
  : null

export const AppAuthProvider: React.FC<React.PropsWithChildren> = ({
  children,
}) => {
  if (LocalAppAuthProvider && AUTH0_CONFIG.localAuthEnabled) {
    return (
      <Suspense fallback={<AppAuthContext.Provider value={defaultContextValue}>
        {children}
      </AppAuthContext.Provider>}>
        <LocalAppAuthProvider>{children}</LocalAppAuthProvider>
      </Suspense>
    )
  }

  if (!EnabledAppAuthProvider || !AUTH0_CONFIG.isEnabled) {
    return (
      <AppAuthContext.Provider value={defaultContextValue}>
        {children}
      </AppAuthContext.Provider>
    )
  }

  return (
    <Suspense
      fallback={
        <AppAuthContext.Provider value={defaultContextValue}>
          {children}
        </AppAuthContext.Provider>
      }
    >
      <EnabledAppAuthProvider>{children}</EnabledAppAuthProvider>
    </Suspense>
  )
}

export function useAppAuth(): AppAuthContextValue {
  return useContext(AppAuthContext)
}
