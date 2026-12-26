import assert from 'node:assert/strict'
import test from 'node:test'
import { advanceTable, createTable, TableActionError } from '../../src/lib/table.ts'
import type { AppGameState, AppPlayer, Card, Rank } from '../../src/lib/types.ts'

function cards(...ranks: Rank[]): Card[] {
  return ranks.map((rank, index) => ({ rank, suit: 'hearts', id: String(index) })).reverse()
}

function createGame(): AppGameState {
  const players: AppPlayer[] = ['first', 'second'].map((id) => ({ id, name: id, chips: 100, hand: [], currentBet: 0, status: 'waiting' }))
  return createTable({ roomId: 'LOCAL', players, phase: 'betting', isOnline: false, maxPlayers: 2, startingChips: 100, minBet: 50 })
}

function betsPlaced() {
  const first = advanceTable(createGame(), { type: 'bet', amount: 50 }, 'first').game
  return advanceTable(first, { type: 'bet', amount: 50 }, 'second').game
}

function dealHands() {
  return advanceTable({ ...betsPlaced(), deck: cards('10', '8', '10', '7', '10', '6', '3', '2') }, { type: 'deal' }).game
}

test('the active table enforces wager limits and actor order, and skips an absent seat', () => {
  const game = createGame()
  assert.throws(() => advanceTable(game, { type: 'bet', amount: 50 }, 'second'), TableActionError)
  for (const amount of [0, 25, 50.5, 101, NaN, Infinity]) {
    assert.throws(() => advanceTable(game, { type: 'bet', amount }, 'first'), TableActionError)
  }

  const left = { ...game, players: [{ ...game.players[0], inactive: true }, game.players[1]] }
  const skipped = advanceTable(left, { type: 'skip' }, 'first').game
  assert.equal(skipped.currentPlayerIndex, 1)
  assert.equal(skipped.players[0].status, 'lost')
  const bet = advanceTable(skipped, { type: 'bet', amount: 50 }, 'second').game
  assert.equal(bet.phase, 'dealing')
  const dealt = advanceTable({ ...bet, deck: cards('10', '10', '10', '7') }, { type: 'deal' }).game
  assert.deepEqual(dealt.players.map((player) => player.hand.length), [0, 2])

  const stood = advanceTable(dealt, { type: 'skip' }, 'second').game
  assert.equal(stood.players[1].status, 'standing')
  const { game: results } = advanceTable(stood, { type: 'dealer' })
  const next = advanceTable(results, { type: 'next-round' }, 'second').game
  assert.equal(next.currentPlayerIndex, 1)
  assert.equal(next.players[0].status, 'lost')
  assert.equal(next.roundNumber, 2)
})

test('hitting 21 advances the turn and the active table settles each bet once', () => {
  const dealt = dealHands()
  const hit = advanceTable(dealt, { type: 'hit' }, 'first').game
  assert.equal(hit.players[0].status, 'standing')
  assert.equal(hit.currentPlayerIndex, 1)
  const stood = advanceTable(hit, { type: 'stand' }, 'second').game
  const { game, entries } = advanceTable(stood, { type: 'dealer' })
  assert.equal(game.phase, 'results')
  assert.deepEqual(game.players.map((player) => player.chips), [150, 50])
  assert.deepEqual(entries.map((entry) => [entry.result, entry.profit]), [['won', 50], ['lost', -50]])
  assert.throws(() => advanceTable(game, { type: 'dealer' }), TableActionError)
})

test('an exhausted active table deck refunds all wagers at any draw point', () => {
  const dealt = dealHands()
  const hit = advanceTable(dealt, { type: 'hit' }, 'first').game
  const stood = advanceTable(hit, { type: 'stand' }, 'second').game
  for (const result of [
    advanceTable({ ...betsPlaced(), deck: cards('10', '7') }, { type: 'deal' }),
    advanceTable({ ...dealt, deck: [] }, { type: 'hit' }, 'first'),
    advanceTable({ ...stood, deck: [] }, { type: 'dealer' }),
  ]) {
    assert.equal(result.game.phase, 'results')
    assert.match(result.game.roundNotice ?? '', /refunded/)
    assert.deepEqual(result.game.players.map((player) => player.chips), [100, 100])
    assert.deepEqual(result.entries.map((entry) => [entry.result, entry.profit]), [['push', 0], ['push', 0]])
  }
})
