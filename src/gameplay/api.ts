import type { NinesApiClient } from '../api/ninesApiClient'
import { invalidApiResponse } from '../api/apiError'
import { parseGameplayState, type GameplayState, type WagerResult } from './types'

export async function getGameplayState(
  client: NinesApiClient,
  raceRef: string | null,
  expectedPlayerId: string,
  signal?: AbortSignal,
): Promise<GameplayState> {
  const query = raceRef ? `?raceRef=${encodeURIComponent(raceRef)}` : ''
  const { data, correlationId } = await client.request<unknown>(`/v1/gameplay${query}`, { signal })
  try {
    return parseGameplayState(data, expectedPlayerId)
  } catch {
    throw invalidApiResponse(correlationId)
  }
}

export async function submitWager(client: NinesApiClient, input: {
  raceRef: string
  selectionId: string
  stakeMinor: string
  idempotencyKey: string
}): Promise<WagerResult> {
  const { data } = await client.request<WagerResult>('/v1/wagers', {
    method: 'POST',
    idempotencyKey: input.idempotencyKey,
    body: { raceRef: input.raceRef, selectionId: input.selectionId,
      stakeMinor: input.stakeMinor },
  })
  return data
}
