import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createNinesApiClient } from '../src/api/ninesApiClient'
import { getWithdrawalHistory, requestWithdrawal } from '../src/withdrawals/api'
import { parseWithdrawalState, withdrawalStatusLabel } from '../src/withdrawals/types'

const playerA = '6e91af93-fdef-42ec-bc45-b252e7352879'
const playerB = '77764bad-e5a7-5b66-a91e-65e1602f8bf6'

function state(playerId = playerA, status = 'provider_pending') {
  return { schemaVersion: 'nines-player-withdrawals.v1', playerId,
    balance: { currency: 'NINES', scale: 6, availableMinor: '80000000',
      lockedMinor: '20000000', displayMinor: '100000000', effectiveStatus: 'active',
      asOf: '2026-11-10T00:00:00.000Z' }, withdrawals: [{
        withdrawalRequestId: 'wd_req_local', playerId, currency: 'NINES',
        amountMinorUnits: '20000000', status, reviewReasonCode: null,
        failureReasonCode: null, createdAt: '2026-11-10T00:00:00.000Z',
        updatedAt: '2026-11-10T00:00:00.000Z', reservedAt: '2026-11-10T00:00:00.000Z',
        cancelledAt: null, providerSubmission: { provider: 'simulated',
          providerStatus: 'pending', lastSubmittedAt: '2026-11-10T00:00:00.000Z',
          lastStatusSyncedAt: null },
      }] }
}

describe('player withdrawal contracts', () => {
  it('accepts exact ledger-backed states and rejects another player', () => {
    assert.equal(parseWithdrawalState(state(), playerA).balance.lockedMinor, '20000000')
    assert.throws(() => parseWithdrawalState(state(playerB), playerA))
    assert.throws(() => parseWithdrawalState({ ...state(), balance: {
      ...state().balance, availableMinor: '1.5' } }, playerA))
  })

  it('uses authenticated API requests and preserves withdrawal idempotency keys', async () => {
    const requests: Array<{ url: string; headers: Headers; body: string | null }> = []
    const client = createNinesApiClient({ baseUrl: 'https://api.example.test',
      getAccessToken: async () => 'player-token', fetchImpl: async (url, init) => {
        requests.push({ url: String(url), headers: new Headers(init?.headers),
          body: typeof init?.body === 'string' ? init.body : null })
        return Response.json(state())
      } })
    await getWithdrawalHistory(client, playerA)
    await requestWithdrawal(client, { playerId: playerA, amountMinor: '20000000',
      idempotencyKey: 'p15-withdrawal' })
    assert.equal(requests[0]?.headers.get('authorization'), 'Bearer player-token')
    assert.equal(requests[1]?.headers.get('idempotency-key'), 'p15-withdrawal')
    assert.deepEqual(JSON.parse(requests[1]?.body ?? '{}'), { amountMinor: '20000000' })
  })

  it('presents pending, completed, and released-failure states without inventing success', () => {
    assert.equal(withdrawalStatusLabel('provider_pending'), 'Pending provider completion')
    assert.equal(withdrawalStatusLabel('completed'), 'Completed')
    assert.equal(withdrawalStatusLabel('provider_failure_released'), 'Failed · funds released')
  })
})
