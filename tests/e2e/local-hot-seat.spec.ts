import { expect, test, type Page } from '@playwright/test'
import type { AppGameState, Card } from '../../src/lib/types'

const tableKey = 'blackjack:local-table:v1'

async function openSetup(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/blackjack/i)
  await page.getByRole('tab', { name: 'Local Hot-Seat' }).click()
}

const start = (page: Page) => page.getByRole('button', { name: 'Start Local Game' })
const confirm = (page: Page) => page.getByRole('button', { name: 'Confirm Bet' })
const wager = (page: Page) => page.getByRole('slider', { name: 'Bet amount in chips' })

function fixture(overrides: Partial<AppGameState> = {}): AppGameState {
  const ranks: Card['rank'][] = ['5', '7', 'K', '8', '9', '6', '10']
  return {
    roomId: 'LOCAL1',
    players: ['Ava', 'Ben'].map((name, index) => ({
      name, id: 'seat-' + index, chips: 100, currentBet: 0, hand: [], status: 'waiting',
    })),
    deck: ranks.map((rank, index) => ({ id: String(index), rank, suit: 'spades' })),
    currentPlayerIndex: 0,
    phase: 'betting',
    dealerHand: [],
    dealerRevealed: false,
    roundNumber: 1,
    maxPlayers: 2,
    isOnline: false,
    startingChips: 100,
    minBet: 50,
    ...overrides,
  }
}

async function openFixture(page: Page, game: AppGameState, drafts: Record<string, number> = {}) {
  await page.addInitScript(({ key, game, drafts }) => {
    sessionStorage.setItem(key, JSON.stringify({ game, drafts }))
  }, { key: tableKey, game, drafts })
  await page.goto('/')
}

test('seat editing restores focus and a wager draft belongs to its seat', async ({ page }) => {
  await openSetup(page)
  await page.getByRole('tab', { name: 'Online Multiplayer' }).click()
  await page.getByLabel('Starting Chips', { exact: true }).fill('700')
  await page.getByLabel('Minimum Bet', { exact: true }).fill('75')
  await page.getByRole('tab', { name: 'Local Hot-Seat' }).click()
  const edit = page.getByRole('button', { name: 'Edit Player 1, seat 1' })
  await edit.click()
  const editor = page.getByRole('textbox', { name: 'Name for seat 1' })
  await editor.fill('Ava')
  await editor.press('Enter')
  await expect(page.getByRole('button', { name: 'Edit Ava, seat 1' })).toBeFocused()

  await start(page).click()
  await expect(page.getByRole('heading', { name: 'Ava' })).toBeVisible()
  await expect(page.getByText(/500\s*chips/i)).toHaveCount(2)
  await page.getByRole('button', { name: '200', exact: true }).click()
  await expect(wager(page)).toHaveAttribute('aria-valuenow', '200')
  await confirm(page).click()
  await expect(page.getByText('Player 2, place your bet.')).toBeVisible()
  await expect(wager(page)).toHaveAttribute('aria-valuenow', '10')
  await page.reload()
  await expect(page.getByText('Player 2, place your bet.')).toBeVisible()
  await expect(wager(page)).toHaveAttribute('aria-valuenow', '10')
})

test('deterministic hit and stand settle exact balances and advance a round', async ({ page }) => {
  await openFixture(page, fixture())
  await confirm(page).click()
  await expect(page.getByText('Ben, place your bet.')).toBeVisible()
  await confirm(page).click()
  await page.getByRole('button', { name: 'Hit', exact: true }).click()
  await expect(page.getByText('It is Ben’s turn.')).toBeVisible()
  await page.getByRole('button', { name: 'Stand', exact: true }).click()
  const nextRound = page.getByRole('button', { name: 'Next Round' })
  await expect(nextRound).toBeVisible()
  await expect(page.getByText(/150\s*chips/i)).toBeVisible()
  await expect(page.getByText(/100\s*chips/i)).toBeVisible()
  await page.getByRole('button', { name: 'Analytics' }).click()
  await expect(page.getByRole('heading', { name: 'Analytics Dashboard' })).toBeVisible()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await nextRound.click()
  await expect(page.getByText('Round 2', { exact: true })).toBeVisible()
})

test('Half cannot select a wager below the minimum', async ({ page }) => {
  const game = fixture({ roundNumber: 2 })
  game.players[0].chips = 50
  await openFixture(page, game, { 'seat-0': 75 })
  await expect(page.getByRole('button', { name: 'Half', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '50', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await confirm(page).click()
  const saved: { game: AppGameState; drafts: Record<string, number> } = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), tableKey)
  expect(saved.game.players[0]).toMatchObject({ currentBet: 50, chips: 0 })
  expect(saved.drafts['seat-0']).toBe(50)
})

test('leaving clears a pending dealer transition before starting another game', async ({ page }) => {
  await page.clock.install()
  await openFixture(page, fixture({ phase: 'dealer-turn' }))
  await page.getByRole('button', { name: 'Leave Game' }).click()
  await start(page).click()
  await page.clock.fastForward(4000)
  await expect(page.getByText('Player 1, place your bet.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Next Round' })).toHaveCount(0)
})

test('four-seat play fits a phone viewport and offers named controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openSetup(page)
  await page.getByRole('button', { name: '4', exact: true }).click()
  await start(page).click()
  await expect(wager(page)).toBeVisible()
  await expect(page.getByRole('button', { name: /Increase bet/ })).toBeEnabled()
  const box = await confirm(page).boundingBox()
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(390)

  for (let seat = 1; seat <= 4; seat++) {
    await expect(page.getByText(`Player ${seat}, place your bet.`)).toBeVisible()
    await confirm(page).click()
  }
  const table = page.getByRole('region', { name: 'Blackjack table' })
  const hand = table.getByRole('region', { name: 'Player 4', exact: true })
  await expect(hand.getByRole('img')).toHaveCount(2)
  const handBounds = await hand.boundingBox()
  expect(handBounds!.x + handBounds!.width).toBeLessThanOrEqual(390)
  await expect(hand.getByRole('img').first()).toHaveCSS('animation-name', 'none')
  const widths = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: innerWidth }))
  expect(widths.content).toBeLessThanOrEqual(widths.viewport)
})
