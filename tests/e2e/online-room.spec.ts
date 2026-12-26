import { expect, test, type Page } from '@playwright/test'
import type { RoomSessionResponse } from '../../src/lib/roomProtocol'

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

test('a guest can retry a lost admission response after reloading', async ({ page: host, browser, baseURL }) => {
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
    await join.getByLabel('Room Code', { exact: true }).fill(roomCode)
    await join.getByLabel('Your Name', { exact: true }).fill('Ben')
    const retried = guest.waitForResponse(res => res.url().endsWith(joinPath) && res.status() === 201)
    await join.getByRole('button', { name: 'Join Room' }).click()
    const recovered = await (await retried).json() as RoomSessionResponse
    expect(admittedPlayerId).toBeDefined()
    expect(recovered.room.playerId).toBe(admittedPlayerId)
    await expect(guest.getByText(/waiting for host/i)).toBeVisible()
  } finally {
    await guestContext.close()
  }
})
