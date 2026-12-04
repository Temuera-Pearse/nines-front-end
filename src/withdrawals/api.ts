import { invalidApiResponse } from '../api/apiError'
import type { NinesApiClient } from '../api/ninesApiClient'
import { parseWithdrawalState, type PlayerWithdrawalState } from './types'

async function checked(request: Promise<{ data: unknown; correlationId: string | null }>,
  expectedPlayerId: string): Promise<PlayerWithdrawalState> {
  const { data, correlationId } = await request
  try { return parseWithdrawalState(data, expectedPlayerId) }
  catch { throw invalidApiResponse(correlationId) }
}

export function getWithdrawalHistory(client: NinesApiClient, playerId: string,
  signal?: AbortSignal): Promise<PlayerWithdrawalState> {
  return checked(client.request('/v1/withdrawals', { signal }), playerId)
}

export function requestWithdrawal(client: NinesApiClient, input: {
  playerId: string
  amountMinor: string
  idempotencyKey: string
}): Promise<PlayerWithdrawalState> {
  return checked(client.request('/v1/withdrawals', { method: 'POST',
    idempotencyKey: input.idempotencyKey, body: { amountMinor: input.amountMinor } }), input.playerId)
}

export function cancelWithdrawal(client: NinesApiClient, input: {
  playerId: string
  withdrawalRequestId: string
  idempotencyKey: string
}): Promise<PlayerWithdrawalState> {
  return checked(client.request(`/v1/withdrawals/${encodeURIComponent(input.withdrawalRequestId)}/cancel`, {
    method: 'POST', idempotencyKey: input.idempotencyKey,
  }), input.playerId)
}
