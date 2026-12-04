export type WagerStatus =
  | 'accepted'
  | 'rejected'
  | 'settlement_pending'
  | 'settled_win'
  | 'settled_loss'
  | 'voided'
  | 'manual_review'

export interface PlayerBalance {
  currency: 'NINES'
  scale: 6
  availableMinor: string
  lockedMinor: string
  displayMinor: string
  effectiveStatus: string
  asOf: string
}

export interface PlayerWager {
  betId: string
  raceRef: string
  selectionId: string
  stakeMinor: string
  status: WagerStatus
  rejectionCode: string | null
  acceptedAt: string | null
  updatedAt: string
  poolStatus: string
  winningSelectionId: string | null
  settlementStatus: string | null
  settledAt: string | null
  payoutMinor: string | null
}

export interface GameplayState {
  schemaVersion: 'nines-player-gameplay-state.v1'
  playerId: string
  balance: PlayerBalance
  wagers: PlayerWager[]
}

export interface WagerResult {
  schemaVersion: 'nines-place-bet-result.v1'
  result: 'accepted' | 'replayed' | 'rejected'
  betId: string
  raceRef: string
  selectionId: string
  stake: { currency: 'NINES'; scale: 6; minorUnits: string }
  rejectionCode: string | null
  effectiveAt: string
}

const NON_NEGATIVE_MINOR = /^(0|[1-9][0-9]*)$/
const WAGER_STATUSES = new Set<WagerStatus>([
  'accepted', 'rejected', 'settlement_pending', 'settled_win',
  'settled_loss', 'voided', 'manual_review',
])

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function parseWager(value: unknown): PlayerWager {
  if (!value || typeof value !== 'object') throw new Error('Invalid gameplay wager')
  const wager = value as Record<string, unknown>
  if (typeof wager.betId !== 'string' || typeof wager.raceRef !== 'string' ||
      typeof wager.selectionId !== 'string' || typeof wager.stakeMinor !== 'string' ||
      !NON_NEGATIVE_MINOR.test(wager.stakeMinor) || typeof wager.status !== 'string' ||
      !WAGER_STATUSES.has(wager.status as WagerStatus) ||
      !nullableString(wager.rejectionCode) || !nullableString(wager.acceptedAt) ||
      !validTimestamp(wager.updatedAt) || typeof wager.poolStatus !== 'string' ||
      !nullableString(wager.winningSelectionId) || !nullableString(wager.settlementStatus) ||
      !nullableString(wager.settledAt) || !nullableString(wager.payoutMinor) ||
      (wager.payoutMinor !== null && !NON_NEGATIVE_MINOR.test(wager.payoutMinor)) ||
      (wager.acceptedAt !== null && !validTimestamp(wager.acceptedAt)) ||
      (wager.settledAt !== null && !validTimestamp(wager.settledAt))) {
    throw new Error('Invalid gameplay wager')
  }
  return wager as unknown as PlayerWager
}

export function parseGameplayState(value: unknown, expectedPlayerId: string): GameplayState {
  if (!value || typeof value !== 'object') throw new Error('Invalid gameplay state')
  const state = value as Record<string, unknown>
  const balance = state.balance as Record<string, unknown> | null
  if (state.schemaVersion !== 'nines-player-gameplay-state.v1' ||
      state.playerId !== expectedPlayerId || !balance || balance.currency !== 'NINES' ||
      balance.scale !== 6 || typeof balance.availableMinor !== 'string' ||
      typeof balance.lockedMinor !== 'string' || typeof balance.displayMinor !== 'string' ||
      !NON_NEGATIVE_MINOR.test(balance.availableMinor) ||
      !NON_NEGATIVE_MINOR.test(balance.lockedMinor) ||
      !NON_NEGATIVE_MINOR.test(balance.displayMinor) ||
      typeof balance.effectiveStatus !== 'string' || !validTimestamp(balance.asOf) ||
      !Array.isArray(state.wagers)) {
    throw new Error('Invalid gameplay state')
  }
  return {
    schemaVersion: 'nines-player-gameplay-state.v1',
    playerId: expectedPlayerId,
    balance: balance as unknown as PlayerBalance,
    wagers: state.wagers.map(parseWager),
  }
}
