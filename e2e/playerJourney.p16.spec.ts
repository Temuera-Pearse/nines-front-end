import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test'

const controlUrl = process.env.P16_CONTROL_URL ?? 'http://127.0.0.1:3210/'
const controlSecret = process.env.P16_CONTROL_SECRET ?? ''
const playerAId = process.env.P16_PLAYER_A_ID ?? ''
const playerBId = process.env.P16_PLAYER_B_ID ?? ''
const expectedWinner = process.env.P16_EXPECTED_WINNER ?? 'horse-2'

async function control(request: APIRequestContext, action: string, method: 'get' | 'post' = 'post') {
  const response = await request[method](new URL(`/__p16/control/${action}`, controlUrl).toString(), {
    headers: { 'x-p16-control-secret': controlSecret },
  })
  expect(response.ok(), `${method.toUpperCase()} ${action}: ${await response.text()}`).toBeTruthy()
  return response
}

function balance(page: Page) {
  return page.getByLabel('Ledger-backed NINES balance').first()
}

async function expectBalance(page: Page, available: string, reserved: string, total: string) {
  const region = balance(page)
  await expect(region).toContainText(`Available${available} NINES`)
  await expect(region).toContainText(`Reserved${reserved} NINES`)
  await expect(region).toContainText(`Total${total} NINES`)
}

async function browserSession(page: Page) {
  return page.evaluate(() => JSON.parse(
    sessionStorage.getItem('nines.p16.local-auth-session') ?? '{}',
  ) as { accessToken?: string })
}

async function continueUnlessIdentityChangeCancelled(route: Route) {
  try {
    await route.continue()
  } catch (error) {
    if (!String(error).includes('Route is already handled')) throw error
  }
}

test('complete player journey remains ledger-backed through failures and identity switching',
  async ({ page, request }, testInfo) => {
    expect(controlSecret).not.toBe('')
    expect(playerAId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(playerBId).toMatch(/^[0-9a-f-]{36}$/i)
    const consoleErrors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })

    await page.goto('/')
    await expect(page.getByTestId('local-auth-controls')).toBeVisible()
    await expect(page.getByText('Sign in to view your authoritative balance')).toBeVisible()

    await expect.poll(async () => page.evaluate(async () => {
      const response = await fetch('/race/current')
      const current = await response.json() as { bettingClosesAt?: string }
      return current.bettingClosesAt ? Date.parse(current.bettingClosesAt) - Date.now() : 0
    }), { timeout: 90_000, intervals: [500] }).toBeGreaterThan(22_000)

    let delayInitialGameplay = true
    await page.route('**/v1/gameplay**', async (route) => {
      if (delayInitialGameplay) {
        delayInitialGameplay = false
        await new Promise((resolve) => setTimeout(resolve, 700))
      }
      await route.continue()
    })
    await page.getByRole('button', { name: 'Use Player A' }).click()
    await expect(page.getByTestId('local-auth-subject')).toHaveText('local|p16-player-a')
    await expect(balance(page).getByText('Loading ledger balance…')).toBeVisible()
    await expectBalance(page, '100.000000', '0.000000', '100.000000')
    await page.unroute('**/v1/gameplay**')

    await page.locator('button[aria-label$="account menu"]').click()
    await page.getByRole('menuitem', { name: /Account and verification/ }).click()
    const drawer = page.getByRole('dialog', { name: 'Account' })
    await expect(drawer.getByRole('heading', { name: 'P1.6 Player A' })).toBeVisible()
    await expect(drawer).toContainText('Account: Active')
    await expect(drawer).toContainText('NINES wagering: available when betting is open')
    await drawer.getByRole('button', { name: 'Close account panel' }).click()

    await control(request, 'api/stop')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(balance(page).getByRole('alert')).toBeVisible()
    await expect(balance(page)).toContainText('—')
    await expect(page.getByText('Wagering is paused until the ledger balance is available')).toBeVisible()
    await control(request, 'api/start')
    await balance(page).getByRole('button', { name: 'Retry' }).click()
    await expectBalance(page, '100.000000', '0.000000', '100.000000')

    await control(request, 'financial/stop')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(balance(page).getByRole('alert')).toBeVisible()
    await expect(page.getByText('Wagering is paused until the ledger balance is available')).toBeVisible()
    await control(request, 'financial/start')
    await balance(page).getByRole('button', { name: 'Retry' }).click()
    await expectBalance(page, '100.000000', '0.000000', '100.000000')

    const entrants = page.locator('.player-gameplay-card__entrants button')
    await expect(entrants).toHaveCount(9)
    await entrants.nth(2).click()
    const stake = page.getByLabel('Stake (NINES)')
    await stake.fill('100.000001')
    await page.getByRole('button', { name: 'BET', exact: true }).click()
    await expect(page.getByText('Stake exceeds your available NINES balance')).toBeVisible()

    await stake.fill('20.000000')
    let committedBetId = ''
    let interruptWagerResponse = true
    await page.route('**/v1/wagers', async (route) => {
      if (route.request().method() === 'POST' && interruptWagerResponse) {
        interruptWagerResponse = false
        const committed = await route.fetch()
        const body = await committed.json() as { betId?: string }
        committedBetId = body.betId ?? ''
        await route.abort('failed')
        return
      }
      await route.continue()
    })
    await page.getByRole('button', { name: 'BET', exact: true }).click()
    await expect(page.locator('.player-gameplay-card__message')).toBeVisible()
    await page.unroute('**/v1/wagers')
    const replayResponse = page.waitForResponse((response) =>
      response.url().endsWith('/v1/wagers') && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'BET', exact: true }).click()
    const replay = await (await replayResponse).json() as { result: string; betId: string }
    expect(replay).toMatchObject({ result: 'replayed', betId: committedBetId })
    await expect(page.getByText('Wager already accepted')).toBeVisible()
    await expectBalance(page, '80.000000', '20.000000', '100.000000')

    const raceRef = (await page.locator('.player-gameplay-card__eyebrow').textContent())
      ?.replace(/^Race\s+/, '') ?? ''
    await expect(page.locator('.player-gameplay-card__status')).not.toHaveText('OPEN', {
      timeout: 45_000,
    })
    const session = await browserSession(page)
    expect(session.accessToken).toBeTruthy()
    const afterClose = await page.evaluate(async ({ token, race, winner }) => {
      const response = await fetch('/v1/wagers', { method: 'POST', headers: {
        authorization: `Bearer ${token}`, 'content-type': 'application/json',
        'idempotency-key': 'p16-after-close-browser',
      }, body: JSON.stringify({ raceRef: race, selectionId: winner, stakeMinor: '1000000' }) })
      return response.json()
    }, { token: session.accessToken!, race: raceRef, winner: expectedWinner }) as {
      result: string; rejectionCode: string
    }
    expect(afterClose.result).toBe('rejected')
    expect(['BETTING_WINDOW_CLOSED', 'POOL_NOT_OPEN']).toContain(afterClose.rejectionCode)

    await expect(balance(page)).toContainText('Available98.000000 NINES', { timeout: 60_000 })
    await expectBalance(page, '98.000000', '0.000000', '98.000000')
    const settledProjection = await page.evaluate(async ({ token, race }) => {
      const response = await fetch(`/v1/gameplay?raceRef=${encodeURIComponent(race)}`, {
        headers: { authorization: `Bearer ${token}` },
      })
      return response.json()
    }, { token: session.accessToken!, race: raceRef }) as {
      wagers: Array<{ betId: string; status: string; payoutMinor: string;
        settlementStatus: string; winningSelectionId: string }>
    }
    expect(settledProjection.wagers).toContainEqual(expect.objectContaining({
      betId: committedBetId, status: 'settled_win', payoutMinor: '18000000',
      settlementStatus: 'completed', winningSelectionId: expectedWinner,
    }))

    await page.evaluate(() => { window.location.hash = '#account' })
    await expect(drawer).toBeVisible()
    const amount = drawer.getByLabel('Amount (NINES)')
    await amount.fill('10.000000')
    await drawer.getByRole('button', { name: 'Review withdrawal' }).click()
    let committedWithdrawalId = ''
    let interruptWithdrawalResponse = true
    await page.route('**/v1/withdrawals', async (route) => {
      if (route.request().method() === 'POST' && interruptWithdrawalResponse) {
        interruptWithdrawalResponse = false
        const committed = await route.fetch()
        const body = await committed.json() as { withdrawals?: Array<{withdrawalRequestId: string}> }
        committedWithdrawalId = body.withdrawals?.[0]?.withdrawalRequestId ?? ''
        await route.abort('failed')
        return
      }
      await route.continue()
    })
    await drawer.getByRole('button', { name: 'Confirm withdrawal' }).click()
    await expect(drawer.getByRole('alert')).toBeVisible()
    await page.unroute('**/v1/withdrawals')
    const withdrawalReplayResponse = page.waitForResponse((response) =>
      response.url().endsWith('/v1/withdrawals') && response.request().method() === 'POST')
    await drawer.getByRole('button', { name: 'Confirm withdrawal' }).click()
    const withdrawalReplay = await (await withdrawalReplayResponse).json() as {
      withdrawals: Array<{withdrawalRequestId: string}>
    }
    expect(withdrawalReplay.withdrawals[0]?.withdrawalRequestId).toBe(committedWithdrawalId)
    await expect(drawer.getByText('Pending provider completion')).toBeVisible()
    await expect(drawer.getByText('Completed')).toBeVisible({ timeout: 15_000 })
    await expectBalance(page, '88.000000', '0.000000', '88.000000')

    await page.evaluate(async ({ token }) => {
      await fetch('/v1/withdrawals', { method: 'POST', headers: {
        authorization: `Bearer ${token}`, 'content-type': 'application/json',
        'idempotency-key': 'p16-provider-failure',
      }, body: JSON.stringify({ amountMinor: '1000000', simulationOutcome: 'failure' }) })
    }, { token: session.accessToken! })
    // This fault is injected with raw browser fetch, outside the React action.
    // Reload the authenticated account route so the UI rehydrates the durable
    // withdrawal and follows its non-terminal provider failure to release.
    await page.reload()
    await expect(drawer).toBeVisible()
    await expect(drawer.getByText('Failed · funds released')).toBeVisible({ timeout: 15_000 })
    await expectBalance(page, '88.000000', '0.000000', '88.000000')

    await page.evaluate(async ({ token }) => {
      await fetch('/v1/withdrawals', { method: 'POST', headers: {
        authorization: `Bearer ${token}`, 'content-type': 'application/json',
        'idempotency-key': 'p16-cancelable',
      }, body: JSON.stringify({ amountMinor: '1000000', simulationOutcome: 'cancelable' }) })
    }, { token: session.accessToken! })
    await page.reload()
    await expect(drawer).toBeVisible()
    await expect(drawer.getByRole('button', { name: 'Cancel' })).toBeVisible({ timeout: 15_000 })
    await drawer.getByRole('button', { name: 'Cancel' }).click()
    await expect(drawer.getByText('Cancelled')).toBeVisible()
    await expectBalance(page, '88.000000', '0.000000', '88.000000')

    let delayPlayerB = true
    await page.route('**/v1/gameplay**', async (route) => {
      if (delayPlayerB) {
        delayPlayerB = false
        await new Promise((resolve) => setTimeout(resolve, 800))
      }
      await continueUnlessIdentityChangeCancelled(route)
    })
    await drawer.getByRole('button', { name: 'Close account panel' }).click()
    await page.getByRole('button', { name: 'Use Player B' }).click()
    await expect(page.getByTestId('local-auth-subject')).toHaveText('local|p16-player-b')
    await page.evaluate(() => { window.location.hash = '#account' })
    await expect(drawer).toBeVisible()
    await expect(drawer).not.toContainText('88.000000 NINES')
    await expect(drawer.getByText('Loading ledger balance…')).toBeVisible()
    await expect(drawer.getByRole('heading', { name: 'P1.6 Player B' })).toBeVisible()
    await expectBalance(page, '40.000000', '0.000000', '40.000000')
    await page.unroute('**/v1/gameplay**')

    const ledgerA = await (await control(request,
      `reconciliation?playerId=${encodeURIComponent(playerAId)}`, 'get')).json()
    const ledgerB = await (await control(request,
      `reconciliation?playerId=${encodeURIComponent(playerBId)}`, 'get')).json()
    expect(ledgerA).toMatchObject({ available_minor: '88000000', locked_minor: '0',
      negative_balances: '0', unbalanced_transactions: '0', withdrawal_reserves: '3',
      withdrawal_finalizations: '1', accepted_bet_reservations: '1' })
    expect(ledgerB).toMatchObject({ available_minor: '40000000', locked_minor: '0',
      negative_balances: '0', unbalanced_transactions: '0' })

    await page.screenshot({ path: testInfo.outputPath('p16-final-player-b.png'), fullPage: true })
    const expectedInjectedFailure = /Failed to load resource: (?:the server responded with a status of (?:500|503)|net::ERR_FAILED)/
    expect(consoleErrors.some((message) => message.includes('status of 500'))).toBe(true)
    expect(consoleErrors.some((message) => message.includes('status of 503'))).toBe(true)
    expect(consoleErrors.some((message) => message.includes('net::ERR_FAILED'))).toBe(true)
    expect(consoleErrors.filter((message) => !expectedInjectedFailure.test(message))).toEqual([])
  })
