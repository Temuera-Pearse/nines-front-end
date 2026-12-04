import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { NinesApiError } from '../api/apiError'
import { createNinesApiClient } from '../api/ninesApiClient'
import { createRequestId } from '../api/requestCorrelation'
import { useAppAuth } from '../auth/AppAuthProvider'
import { AUTH0_CONFIG } from '../auth/config'
import { PUBLIC_VIEWER_MODE } from '../config/features'
import { useCurrentPlayer } from '../player/hooks/useCurrentPlayer'
import { RaceStatus, useRaceStore } from '../state/raceStore'
import { getGameplayState, submitWager } from './api'
import {
  GameplayStateLoader,
  type GameplayLoadStatus,
  type GameplayResourceSnapshot,
} from './GameplayStateLoader'
import { parseNinesToMinor } from './money'
import type { GameplayState, WagerResult } from './types'

interface PlayerGameplayContextValue {
  state: GameplayState | null
  status: GameplayLoadStatus
  error: string | null
  submitting: boolean
  lastSubmission: WagerResult | null
  refresh: () => Promise<void>
  placeWager: (selectionId: string, amount: string) => Promise<WagerResult>
}

const PlayerGameplayContext = createContext<PlayerGameplayContextValue | null>(null)

function errorMessage(error: unknown): string {
  if (error instanceof NinesApiError) return error.message
  return error instanceof Error ? error.message : 'Gameplay state could not be loaded'
}

export const PlayerGameplayProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const { auth0SessionIsAuthenticated, getAccessToken, isLoading,
    sessionIdentityKey } = useAppAuth()
  const player = useCurrentPlayer()
  const raceRef = useRaceStore((value) => value.raceRef)
  const raceStatus = useRaceStore((value) => value.status)
  const closesAt = useRaceStore((value) => value.betsCloseAtUtc)
  const client = useMemo(() => createNinesApiClient({ baseUrl: AUTH0_CONFIG.ninesApiUrl,
    getAccessToken }), [getAccessToken])
  const [resource, setResource] = useState<GameplayResourceSnapshot>({
    state: null, status: 'idle', error: null,
  })
  const [submitting, setSubmitting] = useState(false)
  const [lastSubmission, setLastSubmission] = useState<WagerResult | null>(null)
  const submissionInFlight = useRef(false)
  const retryKeys = useRef(new Map<string, string>())

  const playerId = player.status === 'success' ? player.data?.playerId ?? null : null
  const identityKey = sessionIdentityKey && playerId
    ? `${sessionIdentityKey}:${playerId}` : null
  const enabled = !PUBLIC_VIEWER_MODE && !isLoading && auth0SessionIsAuthenticated &&
    identityKey !== null

  const loader = useMemo(() => new GameplayStateLoader(
    (expectedPlayerId, requestedRaceRef, signal) =>
      getGameplayState(client, requestedRaceRef, expectedPlayerId, signal),
    errorMessage,
  ), [client])

  useEffect(() => loader.subscribe(setResource), [loader])

  useEffect(() => {
    void loader.setContext(enabled && identityKey && playerId
      ? { identityKey, playerId, raceRef } : null)
    setLastSubmission(null)
    retryKeys.current.clear()
  }, [enabled, identityKey, loader, playerId, raceRef])

  useEffect(() => () => loader.dispose(), [loader])

  const refresh = useCallback(async () => {
    if (enabled) await loader.refresh(true)
  }, [enabled, loader])

  const placeWager = useCallback(async (selectionId: string, amount: string) => {
    if (!enabled) throw new Error('Sign in is required to place a wager')
    if (submissionInFlight.current) throw new Error('A wager submission is already in progress')
    if (!raceRef) throw new Error('No current race is available')
    if (raceStatus !== RaceStatus.BETS_OPEN || !closesAt || Date.now() >= Date.parse(closesAt)) {
      useRaceStore.getState().setStatus(RaceStatus.BETS_CLOSED)
      await refresh()
      throw new Error('Betting has closed for this race')
    }
    const stakeMinor = parseNinesToMinor(amount)
    if (!resource.state || resource.status !== 'ready') {
      throw new Error('Your ledger balance is unavailable')
    }
    if (BigInt(stakeMinor) > BigInt(resource.state.balance.availableMinor)) {
      throw new Error('Stake exceeds your available NINES balance')
    }
    const fingerprint = `${raceRef}:${selectionId}:${stakeMinor}`
    const idempotencyKey = retryKeys.current.get(fingerprint) ?? createRequestId()
    retryKeys.current.set(fingerprint, idempotencyKey)
    submissionInFlight.current = true
    setSubmitting(true)
    try {
      const result = await submitWager(client, { raceRef, selectionId, stakeMinor, idempotencyKey })
      setLastSubmission(result)
      retryKeys.current.delete(fingerprint)
      await loader.refresh(true)
      if (result.result === 'rejected') {
        if (result.rejectionCode?.toLowerCase().includes('close') ||
            result.rejectionCode?.toLowerCase().includes('window')) {
          useRaceStore.getState().setStatus(RaceStatus.BETS_CLOSED)
        }
        throw new Error(result.rejectionCode ?? 'The wager was rejected')
      }
      return result
    } catch (cause) {
      throw cause
    } finally {
      submissionInFlight.current = false
      setSubmitting(false)
    }
  }, [client, closesAt, enabled, loader, raceRef, raceStatus, refresh,
    resource.state, resource.status])

  useEffect(() => {
    if (!enabled) return
    const reconcile = () => { void loader.refresh(true) }
    const disconnect = () => loader.markUnavailable('Ledger balance unavailable while offline')
    window.addEventListener('focus', reconcile)
    window.addEventListener('online', reconcile)
    window.addEventListener('offline', disconnect)
    return () => { window.removeEventListener('focus', reconcile)
      window.removeEventListener('online', reconcile)
      window.removeEventListener('offline', disconnect) }
  }, [enabled, loader])

  useEffect(() => {
    if (!enabled || (raceStatus !== RaceStatus.FINISHED && raceStatus !== RaceStatus.RESULTS)) return
    void loader.refresh(true)
    const timer = window.setInterval(() => { void loader.refresh() }, 1_500)
    return () => window.clearInterval(timer)
  }, [enabled, loader, raceStatus])

  const value = useMemo(() => ({ state: resource.state, status: resource.status,
    error: resource.error, submitting, lastSubmission, refresh, placeWager }),
  [resource, submitting, lastSubmission, refresh, placeWager])
  return <PlayerGameplayContext.Provider value={value}>{children}</PlayerGameplayContext.Provider>
}

export function usePlayerGameplay(): PlayerGameplayContextValue {
  const value = useContext(PlayerGameplayContext)
  if (!value) throw new Error('usePlayerGameplay must be used within PlayerGameplayProvider')
  return value
}
