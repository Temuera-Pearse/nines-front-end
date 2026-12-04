import React from 'react'
import type { GameplayLoadStatus } from '../../gameplay/GameplayStateLoader'
import { formatNinesMinor } from '../../gameplay/money'
import type { PlayerBalance } from '../../gameplay/types'

interface PlayerBalanceSummaryProps {
  balance: PlayerBalance | null
  status: GameplayLoadStatus
  error: string | null
  onRetry: () => void
}

export const PlayerBalanceSummary: React.FC<PlayerBalanceSummaryProps> = ({
  balance,
  status,
  error,
  onRetry,
}) => {
  const ready = status === 'ready' && balance !== null
  const value = (minor: string | undefined) =>
    ready && minor !== undefined ? `${formatNinesMinor(minor)} NINES` : '—'

  return (
    <section className="player-gameplay-card__balance-region"
      aria-label="Ledger-backed NINES balance" aria-busy={status === 'loading'}>
      <div className="player-gameplay-card__balances">
        <div><span>Available</span><strong>{value(balance?.availableMinor)}</strong></div>
        <div><span>Reserved</span><strong>{value(balance?.lockedMinor)}</strong></div>
        <div><span>Total</span><strong>{value(balance?.displayMinor)}</strong></div>
      </div>
      {status === 'loading' || status === 'idle' ? (
        <p className="player-gameplay-card__balance-state" role="status">
          Loading ledger balance…
        </p>
      ) : null}
      {status === 'error' ? (
        <div className="player-gameplay-card__balance-error" role="alert">
          <span>{error ?? 'Ledger balance is unavailable'}</span>
          <button type="button" onClick={onRetry}>Retry</button>
        </div>
      ) : ready ? (
        <p className="player-gameplay-card__balance-state">
          Financial ledger · as of {new Date(balance.asOf).toLocaleTimeString()}
        </p>
      ) : null}
    </section>
  )
}
