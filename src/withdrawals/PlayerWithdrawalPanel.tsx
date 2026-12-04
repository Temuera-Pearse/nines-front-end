import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { createNinesApiClient } from '../api/ninesApiClient'
import { createRequestId } from '../api/requestCorrelation'
import { useAppAuth } from '../auth/AppAuthProvider'
import { AUTH0_CONFIG } from '../auth/config'
import { formatNinesMinor, parseNinesToMinor } from '../gameplay/money'
import { usePlayerGameplay } from '../gameplay/PlayerGameplayProvider'
import { useCurrentPlayer } from '../player/hooks/useCurrentPlayer'
import { cancelWithdrawal, getWithdrawalHistory, requestWithdrawal } from './api'
import { terminalWithdrawalStatuses, withdrawalStatusLabel,
  type PlayerWithdrawalState } from './types'

export const PlayerWithdrawalPanel: React.FC = () => {
  const { getAccessToken, sessionIdentityKey } = useAppAuth()
  const player = useCurrentPlayer()
  const gameplay = usePlayerGameplay()
  const [state, setState] = useState<PlayerWithdrawalState | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [reviewMinor, setReviewMinor] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const generation = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const requestKeys = useRef(new Map<string, string>())
  const client = useMemo(() => createNinesApiClient({ baseUrl: AUTH0_CONFIG.ninesApiUrl,
    getAccessToken }), [getAccessToken])
  const playerId = player.status === 'success' ? player.data?.playerId ?? null : null
  const identityKey = sessionIdentityKey && playerId ? `${sessionIdentityKey}:${playerId}` : null
  const permitted = player.data?.permissions.withdraw === true

  const load = useCallback(async (force = false) => {
    if (!identityKey || !playerId || !permitted) return
    const current = ++generation.current
    if (force) controller.current?.abort()
    const abort = new AbortController()
    controller.current = abort
    if (!state) setStatus('loading')
    try {
      const next = await getWithdrawalHistory(client, playerId, abort.signal)
      if (current !== generation.current || abort.signal.aborted) return
      setState(next); setStatus('ready'); setError(null)
      await gameplay.refresh()
    } catch (cause) {
      if (current !== generation.current || abort.signal.aborted) return
      setState(null); setStatus('error')
      setError(cause instanceof Error ? cause.message : 'Withdrawals are unavailable')
    }
  }, [client, gameplay, identityKey, permitted, playerId, state])

  useEffect(() => {
    generation.current += 1
    controller.current?.abort()
    setState(null); setError(null); setAmount(''); setReviewMinor(null)
    if (!identityKey || !permitted) { setStatus('idle'); return }
    void load(true)
    return () => controller.current?.abort()
  // load intentionally excluded: this lifecycle is keyed only to authenticated identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identityKey, permitted])

  useEffect(() => {
    if (!state?.withdrawals.some((item) => !terminalWithdrawalStatuses.has(item.status))) return
    const timer = window.setInterval(() => { void load(true) }, 1_000)
    return () => window.clearInterval(timer)
  }, [load, state])

  useEffect(() => {
    const online = () => { void load(true) }
    const offline = () => { generation.current += 1; controller.current?.abort();
      setState(null); setStatus('error'); setError('Withdrawals unavailable while offline') }
    window.addEventListener('online', online); window.addEventListener('offline', offline)
    return () => { window.removeEventListener('online', online); window.removeEventListener('offline', offline) }
  }, [load])

  const review = () => {
    try {
      const minor = parseNinesToMinor(amount)
      if (!state || BigInt(minor) > BigInt(state.balance.availableMinor)) {
        throw new Error('Withdrawal exceeds your available NINES balance')
      }
      setReviewMinor(minor); setError(null)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Invalid withdrawal amount') }
  }

  const confirm = async () => {
    if (!playerId || !reviewMinor) return
    const currentGeneration = generation.current
    const expectedIdentity = identityKey
    const key = requestKeys.current.get(reviewMinor) ?? createRequestId()
    requestKeys.current.set(reviewMinor, key)
    setSubmitting(true); setError(null)
    try {
      const next = await requestWithdrawal(client, { playerId, amountMinor: reviewMinor,
        idempotencyKey: key })
      if (currentGeneration !== generation.current || expectedIdentity !== identityKey) return
      requestKeys.current.delete(reviewMinor)
      setState(next); setStatus('ready'); setAmount(''); setReviewMinor(null)
      await gameplay.refresh()
    } catch (cause) {
      if (currentGeneration === generation.current && expectedIdentity === identityKey) {
        setError(cause instanceof Error ? cause.message : 'Withdrawal request failed')
      }
    } finally {
      if (currentGeneration === generation.current && expectedIdentity === identityKey) {
        setSubmitting(false)
      }
    }
  }

  const cancel = async (withdrawalRequestId: string) => {
    if (!playerId) return
    const currentGeneration = generation.current
    const expectedIdentity = identityKey
    setSubmitting(true); setError(null)
    try {
      const next = await cancelWithdrawal(client, { playerId, withdrawalRequestId,
        idempotencyKey: createRequestId() })
      if (currentGeneration !== generation.current || expectedIdentity !== identityKey) return
      setState(next); await gameplay.refresh()
    } catch (cause) {
      if (currentGeneration === generation.current && expectedIdentity === identityKey) {
        setError(cause instanceof Error ? cause.message : 'Withdrawal cancellation failed')
      }
    } finally {
      if (currentGeneration === generation.current && expectedIdentity === identityKey) {
        setSubmitting(false)
      }
    }
  }

  if (!permitted) return <section className="nines-feature-card"><h3>Withdraw NINES</h3>
    <p>Withdrawals are unavailable for this account.</p></section>

  return <section className="nines-feature-card nines-withdrawal-card">
    <span className="nines-card-eyebrow">Local simulated withdrawal</span>
    <h3>Withdraw NINES</h3>
    <p>No real funds or external payment rails are used.</p>
    {status === 'loading' ? <p role="status">Loading withdrawal history…</p> : null}
    {status === 'error' ? <div className="nines-inline-error" role="alert">
      <p>{error}</p><button className="nines-account-action" type="button"
        onClick={() => void load(true)}>Retry</button></div> : null}
    {status === 'ready' && !reviewMinor ? <div className="nines-withdrawal-form">
      <label htmlFor="withdrawal-amount">Amount (NINES)</label>
      <input id="withdrawal-amount" inputMode="decimal" value={amount}
        onChange={(event) => setAmount(event.target.value)} placeholder="0.000000"
        disabled={submitting} />
      <button className="nines-account-action nines-account-action--primary" type="button"
        disabled={!amount || submitting} onClick={review}>Review withdrawal</button>
    </div> : null}
    {reviewMinor ? <div className="nines-withdrawal-review" role="region"
      aria-label="Review withdrawal">
      <p>Withdraw <strong>{formatNinesMinor(reviewMinor)} NINES</strong>?</p>
      <div className="nines-card-actions">
        <button className="nines-account-action" type="button" disabled={submitting}
          onClick={() => setReviewMinor(null)}>Back</button>
        <button className="nines-account-action nines-account-action--primary" type="button"
          disabled={submitting} onClick={() => void confirm()}>
          {submitting ? 'Requesting…' : 'Confirm withdrawal'}
        </button>
      </div>
    </div> : null}
    {error && status !== 'error' ? <p className="nines-inline-error" role="alert">{error}</p> : null}
    {state?.withdrawals.length ? <div className="nines-withdrawal-history">
      <h3>Withdrawal history</h3>
      {state.withdrawals.map((item) => <article key={item.withdrawalRequestId}>
        <div><strong>{formatNinesMinor(item.amountMinorUnits)} NINES</strong>
          <span>{withdrawalStatusLabel(item.status)}</span></div>
        <small>{new Date(item.updatedAt).toLocaleString()}</small>
        {item.status === 'reserved' ? <button className="nines-account-action" type="button"
          disabled={submitting} onClick={() => void cancel(item.withdrawalRequestId)}>Cancel</button> : null}
      </article>)}
    </div> : null}
  </section>
}
