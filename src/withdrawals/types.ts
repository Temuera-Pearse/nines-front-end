const MINOR = /^(0|[1-9][0-9]*)$/

export interface PlayerWithdrawal {
  withdrawalRequestId: string
  playerId: string
  currency: 'NINES'
  amountMinorUnits: string
  status: string
  reviewReasonCode: string | null
  failureReasonCode: string | null
  createdAt: string
  updatedAt: string
  reservedAt: string | null
  cancelledAt: string | null
  providerSubmission: null | {
    provider: 'simulated'
    providerStatus: string
    lastSubmittedAt: string
    lastStatusSyncedAt: string | null
  }
}

export interface PlayerWithdrawalState {
  schemaVersion: 'nines-player-withdrawals.v1'
  playerId: string
  balance: {
    currency: 'NINES'
    scale: 6
    availableMinor: string
    lockedMinor: string
    displayMinor: string
    effectiveStatus: string
    asOf: string
  }
  withdrawals: PlayerWithdrawal[]
}

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

export function parseWithdrawalState(value: unknown,
  expectedPlayerId: string): PlayerWithdrawalState {
  if (!value || typeof value !== 'object') throw new Error('Invalid withdrawal state')
  const state = value as Record<string, unknown>
  const balance = state.balance as Record<string, unknown> | null
  if (state.schemaVersion !== 'nines-player-withdrawals.v1' ||
      state.playerId !== expectedPlayerId || !balance || balance.currency !== 'NINES' ||
      balance.scale !== 6 || typeof balance.availableMinor !== 'string' ||
      typeof balance.lockedMinor !== 'string' || typeof balance.displayMinor !== 'string' ||
      !MINOR.test(balance.availableMinor) || !MINOR.test(balance.lockedMinor) ||
      !MINOR.test(balance.displayMinor) || !timestamp(balance.asOf) ||
      typeof balance.effectiveStatus !== 'string' || !Array.isArray(state.withdrawals)) {
    throw new Error('Invalid withdrawal state')
  }
  for (const item of state.withdrawals) {
    if (!item || typeof item !== 'object') throw new Error('Invalid withdrawal state')
    const withdrawal = item as Record<string, unknown>
    if (withdrawal.playerId !== expectedPlayerId || withdrawal.currency !== 'NINES' ||
        typeof withdrawal.withdrawalRequestId !== 'string' ||
        typeof withdrawal.amountMinorUnits !== 'string' || !MINOR.test(withdrawal.amountMinorUnits) ||
        typeof withdrawal.status !== 'string' || !timestamp(withdrawal.createdAt) ||
        !timestamp(withdrawal.updatedAt)) throw new Error('Invalid withdrawal state')
  }
  return state as unknown as PlayerWithdrawalState
}

export const terminalWithdrawalStatuses = new Set([
  'completed', 'cancelled', 'rejected', 'provider_failure_released',
  'provider_failed_terminal', 'provider_rejected_terminal', 'provider_unknown_reviewed', 'failed',
])

export function withdrawalStatusLabel(status: string): string {
  if (status === 'provider_failure_released') return 'Failed · funds released'
  if (status === 'provider_pending' || status === 'submitted') {
    return 'Pending provider completion'
  }
  if (status === 'reserved' || status === 'submission_pending') return 'Pending'
  return status.replace(/_/g, ' ').replace(/^./, (value) => value.toUpperCase())
}
