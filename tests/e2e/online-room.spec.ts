import { expect, test, type Page } from '@playwright/test'
import type { RoomSessionResponse, RoomView } from '../../src/lib/roomProtocol'

async function openOnline(page: Page) {
  await page.goto('/')
  await page.getByRole('tab', { name: 'Online Multiplayer' }).click()
}

test('a guest joins, enters the table, refreshes into the same seat, and leaves', async ({ page: host, browser, baseURL }) => {
  const guestContext = await browser.newContext({ baseURL })
  try {
    const guest = await guestContext.newPage()
    await openOnline(host)
    const create = host.getByRole('group', { name: 'Create Room', exact: true })
    await create.getByRole('button', { name: 'Create Room' }).click()
    await expect(host.getByRole('alert')).toContainText('Please enter a room name.')
    await create.getByLabel('Room Name', { exact: true }).fill('Review fixture')
    await create.getByLabel('Your Name', { exact: true }).fill('Ava')

    const response = host.waitForResponse(res => res.url().endsWith('/api/rooms') && res.status() === 201)
    await create.getByRole('button', { name: 'Create Room' }).click()
    const { room } = await (await response).json() as RoomSessionResponse
    await expect(host.getByText(room.game.roomId, { exact: true })).toBeVisible()

    await openOnline(guest)
    const join = guest.getByRole('group', { name: 'Join Room', exact: true })
    await join.getByLabel('Room Code', { exact: true }).fill(room.game.roomId)
    await join.getByLabel('Your Name', { exact: true }).fill('Ben')
    await join.getByRole('button', { name: 'Join Room' }).click()
    await expect(guest.getByText(/waiting for host/i)).toBeVisible()
    await host.getByRole('button', { name: 'Start Game' }).click()
    await expect(guest.getByText('Waiting for Ava to bet.')).toBeVisible()
    await expect(guest.getByRole('button', { name: 'Confirm Bet' })).toHaveCount(0)
    await guest.reload()
    await expect(guest.getByText('Waiting for Ava to bet.')).toBeVisible()
    await host.getByRole('button', { name: 'Confirm Bet' }).click()
    await expect(guest.getByText('Ben, place your bet.')).toBeVisible()
    await guest.getByRole('button', { name: 'Leave Game' }).click()
    await expect(guest.getByRole('tab', { name: 'Online Multiplayer' })).toBeVisible()
    await expect(host.getByText('Waiting for Ben to bet.')).toHaveCount(0)
    await host.getByRole('button', { name: 'Leave Game' }).click()
    await expect(host.getByRole('tab', { name: 'Online Multiplayer' })).toBeVisible()
  } finally {
    await guestContext.close()
  }
})

test('a guest can retry a lost admission after a failed join and reload', async ({ page: host, browser, baseURL }) => {
  const guestContext = await browser.newContext({ baseURL })
  try {
    const guest = await guestContext.newPage()
    await openOnline(host)
    const create = host.getByRole('group', { name: 'Create Room', exact: true })
    await create.getByLabel('Room Name', { exact: true }).fill('Retry fixture')
    await create.getByLabel('Your Name', { exact: true }).fill('Ava')
    await create.getByRole('button', { name: '2', exact: true }).click()
    const created = host.waitForResponse(res => res.url().endsWith('/api/rooms') && res.status() === 201)
    await create.getByRole('button', { name: 'Create Room' }).click()
    const { room } = await (await created).json() as RoomSessionResponse
    const roomCode = room.game.roomId
    const joinPath = `/api/rooms/${roomCode}/join`

    await openOnline(guest)
    const join = guest.getByRole('group', { name: 'Join Room', exact: true })
    await join.getByLabel('Room Code', { exact: true }).fill(roomCode)
    await join.getByLabel('Your Name', { exact: true }).fill('Ben')
    let admittedPlayerId: string | undefined
    await guest.route(`**${joinPath}`, async route => {
      const response = await route.fetch()
      const admission = await response.json() as RoomSessionResponse
      admittedPlayerId = admission.room.playerId
      await route.abort()
    }, { times: 1 })
    await join.getByRole('button', { name: 'Join Room' }).click()
    await expect(guest.getByRole('alert')).toContainText('Unable to connect to the room service.')
    await expect(host.getByText('2 / 2 players', { exact: true })).toBeVisible()

    await guest.reload()
    const wrongCode = roomCode.endsWith('0') ? roomCode.slice(0, -1) + '1' : roomCode.slice(0, -1) + '0'
    await guest.route(`**/api/rooms/${wrongCode}/join`, route => route.fulfill({
      status: 404,
      json: { error: 'Room not found.' },
    }))
    await join.getByLabel('Room Code', { exact: true }).fill(wrongCode)
    await join.getByRole('button', { name: 'Join Room' }).click()
    await expect(guest.getByRole('alert')).toContainText('Room not found.')

    await guest.reload()
    await join.getByLabel('Room Code', { exact: true }).fill(roomCode)
    await join.getByLabel('Your Name', { exact: true }).fill('Ben')
    const retried = guest.waitForResponse(res => res.url().endsWith(joinPath))
    await join.getByRole('button', { name: 'Join Room' }).click()
    const retryResponse = await retried
    expect(retryResponse.status()).toBe(201)
    const recovered = await retryResponse.json() as RoomSessionResponse
    expect(admittedPlayerId).toBeDefined()
    expect(recovered.room.playerId).toBe(admittedPlayerId)
    await expect(guest.getByText(/waiting for host/i)).toBeVisible()
  } finally {
    await guestContext.close()
  }
})

test('a late admission can be retried after the original client deadline', async ({ page: guest }) => {
  const created = await guest.request.post('/api/rooms', {
    data: { roomName: 'Retry window', playerName: 'Ava', maxPlayers: 3, startingChips: 500, minBet: 10 },
  })
  expect(created.status()).toBe(201)
  const { room } = await created.json() as RoomSessionResponse
  const roomPath = `/api/rooms/${room.game.roomId}`
  const joinPath = `${roomPath}/join`
  const occupants: string[] = []
  for (const playerName of ['Cam', 'Dev']) {
    const response = await guest.request.post(joinPath, { data: { playerName } })
    expect(response.status()).toBe(201)
    const { token } = await response.json() as RoomSessionResponse
    occupants.push(token)
  }

  const initialTime = Date.UTC(2026, 0, 1)
  await guest.clock.setFixedTime(initialTime)
  await openOnline(guest)
  const join = guest.getByRole('group', { name: 'Join Room', exact: true })
  const joinButton = join.getByRole('button', { name: 'Join Room' })
  await join.getByLabel('Room Code', { exact: true }).fill(room.game.roomId)
  await join.getByLabel('Your Name', { exact: true }).fill('Ben')
  const firstReply = guest.waitForResponse(response => response.url().endsWith(joinPath))
  await joinButton.click()
  const full = await firstReply
  expect(full.status()).toBe(409)
  const originalKey = full.request().headers()['idempotency-key']
  expect(originalKey).toMatch(/^[a-f0-9]{32}$/)
  await expect(guest.getByRole('alert')).toHaveText('This room is full.')

  await guest.clock.setFixedTime(initialTime + 295_000)
  for (const token of occupants) {
    const left = await guest.request.post(`${roomPath}/leave`, { headers: { Authorization: `Bearer ${token}` } })
    expect(left.status()).toBe(204)
  }
  let admittedPlayerId: string | undefined
  let admittedKey: string | undefined
  await guest.route(`**${joinPath}`, async route => {
    admittedKey = route.request().headers()['idempotency-key']
    const response = await route.fetch()
    expect(response.status()).toBe(201)
    const admission = await response.json() as RoomSessionResponse
    admittedPlayerId = admission.room.playerId
    await route.abort()
  }, { times: 1 })
  await joinButton.click()
  await expect(guest.getByRole('alert')).toContainText('Unable to connect to the room service.')
  expect(admittedKey).toBe(originalKey)
  expect(admittedPlayerId).toBeDefined()

  await guest.clock.setFixedTime(initialTime + 301_000)
  await guest.reload()
  await join.getByLabel('Room Code', { exact: true }).fill(room.game.roomId)
  const retryReply = guest.waitForResponse(response => response.url().endsWith(joinPath))
  await joinButton.click()
  const retried = await retryReply
  expect(retried.status()).toBe(201)
  expect(retried.request().headers()['idempotency-key']).toBe(originalKey)
  const recovered = await retried.json() as RoomSessionResponse
  expect(recovered.room.playerId).toBe(admittedPlayerId)
  expect(recovered.room.game.players).toHaveLength(2)
})

test('a funded seat shows a reconnect status while betting is paused', async ({ page }) => {
  const roomId = 'ABC123'
  let view: RoomView = {
    version: 5,
    roomName: 'Paused table',
    playerId: 'host',
    isHost: true,
    game: {
      roomId,
      phase: 'waiting-for-players',
      players: [
        { id: 'host', name: 'Ava', chips: 0, currentBet: 0, hand: [], status: 'lost' },
        { id: 'guest', name: 'Ben', chips: 10, currentBet: 0, hand: [], status: 'lost' },
        { id: 'left', name: 'Cam', chips: 100, currentBet: 0, hand: [], status: 'lost', inactive: true },
      ],
      currentPlayerIndex: 1,
      dealerHand: [],
      dealerRevealed: false,
      roundNumber: 2,
      maxPlayers: 3,
      isOnline: true,
      startingChips: 500,
      minBet: 10,
    },
    history: [],
  }
  await page.addInitScript(session => {
    sessionStorage.setItem('blackjack:room-session:v1', JSON.stringify(session))
  }, { roomId, token: 'test-token' })
  await page.route(`**/api/rooms/${roomId}`, route => route.fulfill({ json: view }))
  await page.goto('/')

  await expect(page.getByText('Betting is paused until a player with enough chips reconnects.')).toBeVisible()
  const benStatus = page.getByRole('status').filter({ hasText: 'Ben:' })
  await expect(benStatus).toHaveText('Ben: Waiting to reconnect')
  await expect(page.getByRole('status').filter({ hasText: 'Ava:' })).toHaveText('Ava: Lost')
  await expect(page.getByRole('status').filter({ hasText: 'Cam:' })).toHaveText('Cam: Lost')

  view = {
    ...view,
    version: view.version + 1,
    game: {
      ...view.game,
      phase: 'betting',
      players: view.game.players.map(player => player.id === 'guest' ? { ...player, status: 'waiting' } : player),
    },
  }
  await expect(benStatus).toHaveText('Ben: Waiting')
  await expect(page.getByText('Waiting for Ben to bet.')).toBeVisible()
})
