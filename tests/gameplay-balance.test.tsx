import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NinesApiError } from '../src/api/apiError'
import { createNinesApiClient } from '../src/api/ninesApiClient'
import { PlayerBalanceSummary } from '../src/components/Gameplay/PlayerBalanceSummary'
import { getGameplayState } from '../src/gameplay/api'
import { GameplayStateLoader } from '../src/gameplay/GameplayStateLoader'
import type { GameplayState } from '../src/gameplay/types'

const playerA = '6e91af93-fdef-42ec-bc45-b252e7352879'
const playerB = '77764bad-e5a7-5b66-a91e-65e1602f8bf6'

function state(playerId: string, availableMinor: string, lockedMinor: string,
  displayMinor: string): GameplayState {
  return {
    schemaVersion: 'nines-player-gameplay-state.v1',
    playerId,
    balance: { currency: 'NINES', scale: 6, availableMinor, lockedMinor,
      displayMinor, effectiveStatus: 'active', asOf: '2026-11-10T00:00:00.000Z' },
    wagers: [],
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

describe('ledger-backed balance presentation', () => {
  it('renders exact available, reserved, and total minor-unit values', () => {
    const balance = state(playerA, '9000000', '1000000', '10000000').balance
    const html = renderToStaticMarkup(<PlayerBalanceSummary balance={balance}
      status="ready" error={null} onRetry={() => undefined} />)
    assert.match(html, /Available/)
    assert.match(html, />9\.000000 NINES</)
    assert.match(html, /Reserved/)
    assert.match(html, />1\.000000 NINES</)
    assert.match(html, /Total/)
    assert.match(html, />10\.000000 NINES</)
    assert.match(html, /Financial ledger/)
  })

  it('renders loading and unavailable states without fabricating a zero balance', () => {
    const loading = renderToStaticMarkup(<PlayerBalanceSummary balance={null}
      status="loading" error={null} onRetry={() => undefined} />)
    const unavailable = renderToStaticMarkup(<PlayerBalanceSummary balance={null}
      status="error" error="Financial unavailable" onRetry={() => undefined} />)
    assert.match(loading, /Loading ledger balance/)
    assert.doesNotMatch(loading, /0\.000000 NINES/)
    assert.match(unavailable, /Financial unavailable/)
    assert.match(unavailable, /Retry/)
    assert.doesNotMatch(unavailable, /0\.000000 NINES/)
  })
})

describe('authenticated gameplay balance retrieval', () => {
  it('retrieves and validates a player-bound ledger projection through API', async () => {
    let authorization: string | null = null
    const client = createNinesApiClient({ baseUrl: 'https://api.example.test',
      getAccessToken: async () => 'player-token', fetchImpl: async (_url, init) => {
        authorization = new Headers(init?.headers).get('authorization')
        return Response.json(state(playerA, '9000000', '1000000', '10000000'))
      } })
    const loaded = await getGameplayState(client, null, playerA)
    assert.equal(authorization, 'Bearer player-token')
    assert.equal(loaded.balance.displayMinor, '10000000')
  })

  it('rejects a valid-looking balance belonging to another player', async () => {
    const client = createNinesApiClient({ baseUrl: 'https://api.example.test',
      getAccessToken: async () => 'player-token',
      fetchImpl: async () => Response.json(state(playerB, '99000000', '0', '99000000')) })
    await assert.rejects(getGameplayState(client, null, playerA),
      (error: unknown) => error instanceof NinesApiError && error.code === 'INVALID_RESPONSE')
  })
})

describe('gameplay balance refresh coordination', () => {
  it('retrieves the initial balance and refreshes after reservation and replay', async () => {
    const responses = [
      state(playerA, '10000000', '0', '10000000'),
      state(playerA, '7000000', '3000000', '10000000'),
      state(playerA, '7000000', '3000000', '10000000'),
    ]
    const loader = new GameplayStateLoader(async () => responses.shift()!, () => 'failed')
    await loader.setContext({ identityKey: 'session-a', playerId: playerA, raceRef: null })
    assert.equal(loader.getSnapshot().state?.balance.availableMinor, '10000000')
    await loader.refresh(true)
    assert.deepEqual(loader.getSnapshot().state?.balance,
      state(playerA, '7000000', '3000000', '10000000').balance)
    await loader.refresh(true)
    assert.equal(loader.getSnapshot().state?.balance.lockedMinor, '3000000')
    assert.equal(loader.getSnapshot().state?.balance.displayMinor, '10000000')
  })

  it('refreshes the available and total balances after settlement', async () => {
    const responses = [state(playerA, '7000000', '3000000', '10000000'),
      state(playerA, '12000000', '0', '12000000')]
    const loader = new GameplayStateLoader(async () => responses.shift()!, () => 'failed')
    await loader.setContext({ identityKey: 'session-a', playerId: playerA,
      raceRef: 'N9-ABCDE-FGHJK' })
    await loader.refresh(true)
    assert.deepEqual(loader.getSnapshot().state?.balance,
      state(playerA, '12000000', '0', '12000000').balance)
  })

  it('clears an authoritative value on API failure and recovers on retry', async () => {
    let attempt = 0
    const loader = new GameplayStateLoader(async () => {
      attempt += 1
      if (attempt === 2) throw new Error('Financial unavailable')
      return state(playerA, attempt === 1 ? '5000000' : '6000000', '0',
        attempt === 1 ? '5000000' : '6000000')
    }, (error) => error instanceof Error ? error.message : 'failed')
    await loader.setContext({ identityKey: 'session-a', playerId: playerA, raceRef: null })
    await loader.refresh(true)
    assert.equal(loader.getSnapshot().status, 'error')
    assert.equal(loader.getSnapshot().state, null)
    await loader.refresh(true)
    assert.equal(loader.getSnapshot().state?.balance.availableMinor, '6000000')
  })

  it('does not allow a stale response to cross a player switch', async () => {
    const first = deferred<GameplayState>()
    const second = deferred<GameplayState>()
    const loader = new GameplayStateLoader((playerId) =>
      playerId === playerA ? first.promise : second.promise, () => 'failed')
    void loader.setContext({ identityKey: 'session-a', playerId: playerA, raceRef: null })
    const switched = loader.setContext({ identityKey: 'session-b', playerId: playerB, raceRef: null })
    assert.equal(loader.getSnapshot().state, null)
    second.resolve(state(playerB, '22000000', '0', '22000000'))
    await switched
    first.resolve(state(playerA, '99000000', '0', '99000000'))
    await first.promise
    await Promise.resolve()
    assert.equal(loader.getSnapshot().state?.playerId, playerB)
    assert.equal(loader.getSnapshot().state?.balance.availableMinor, '22000000')
  })

  it('fails closed while offline and reloads on reconnection', async () => {
    const responses = [state(playerA, '4000000', '1000000', '5000000'),
      state(playerA, '4500000', '0', '4500000')]
    const loader = new GameplayStateLoader(async () => responses.shift()!, () => 'failed')
    await loader.setContext({ identityKey: 'session-a', playerId: playerA, raceRef: null })
    loader.markUnavailable('Ledger balance unavailable while offline')
    assert.equal(loader.getSnapshot().state, null)
    assert.equal(loader.getSnapshot().status, 'error')
    await loader.refresh(true)
    assert.equal(loader.getSnapshot().status, 'ready')
    assert.equal(loader.getSnapshot().state?.balance.availableMinor, '4500000')
  })
})
