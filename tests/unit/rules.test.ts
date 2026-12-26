import assert from 'node:assert/strict'
import test from 'node:test'
import { aggregateStatsByDay, calculatePlayerStatistics } from '../../src/lib/analytics.ts'
import {
  advanceTurn,
  dealInitialCards,
  placeBet,
  playDealerTurn,
  playerHit,
  playerStand,
  prepareNextRound,
  settleRound,
  startRound
} from '../../src/lib/engine.ts'
import type { EngineResult } from '../../src/lib/engine.ts'
import {
  calculateHandValue,
  calculateHandValues,
  calculatePayout,
  createDefaultTableRules,
  createGameMetadata,
  createShoe,
  determineWinner,
  isBlackjack,
  shouldDealerHit
} from '../../src/lib/gameLogic.ts'
import type { BetHistoryEntry, Card, GameState, Player, Rank } from '../../src/lib/types.ts'
import { validateGameState } from '../../src/lib/validator.ts'

function hand(...ranks: Rank[]): Card[] {
  return ranks.map((rank, index) => ({ rank, suit: 'hearts', id: String(index) }))
}

function player(id: string, chips: number): Player {
  return { id, name: id, chips, currentBet: 0, hand: [], status: chips ? 'waiting' : 'lost' }
}

function game(players: Player[], drawOrder: Rank[], penetration = 0.75): GameState {
  const shoe = createShoe(1, penetration)
  // Reserve these cards in draw order without adding or duplicating any physical card.
  const orderedCards = drawOrder.map(rank => {
    const index = shoe.cards.findIndex(card => card.rank === rank)
    assert.ok(index >= 0, `No ${rank} remains in the test shoe`)
    return shoe.cards.splice(index, 1)[0]
  })
  shoe.cards.push(...orderedCards.reverse())

  return {
    roomId: 'TEST',
    players,
    shoe,
    currentPlayerIndex: 0,
    phase: 'betting',
    dealerHand: [],
    dealerRevealed: false,
    roundNumber: 1,
    maxPlayers: 4,
    isOnline: false,
    startingChips: 100,
    rules: { ...createDefaultTableRules(), numDecks: 1, penetration },
    metadata: createGameMetadata('test')
  }
}

function state(result: EngineResult<GameState>): GameState {
  assert.ok(result.success, result.success ? undefined : result.error.message)
  return result.state
}

function errorCode(result: EngineResult<GameState>): string {
  assert.ok(!result.success, 'Expected the transition to be rejected')
  return result.error.code
}

test('hand totals distinguish playable ace values, hard totals and naturals', () => {
  assert.deepEqual(calculateHandValues(hand('A', 'A', '9')), { low: 11, high: 21, hasAce: true })
  assert.deepEqual(calculateHandValues(hand('A', '6')), { low: 7, high: 17, hasAce: true })
  assert.deepEqual(calculateHandValues(hand('A', '6', 'K')), { low: 17, high: 17, hasAce: true })
  assert.equal(calculateHandValue(hand('A', 'K', 'Q', '2')), 23)
  assert.equal(isBlackjack(hand('A', 'A', '9')), false)
  assert.equal(determineWinner(hand('A', 'K'), hand('7', '7', '7')), 'win')
  assert.equal(determineWinner(hand('A', 'K'), hand('A', 'J')), 'push')
  assert.equal(calculatePayout(10, 'win', true), 25)
})

test('dealer hits soft 17 only when configured and stands on hard 17', () => {
  assert.equal(shouldDealerHit(hand('A', '6')), false)
  assert.equal(shouldDealerHit(hand('A', '6'), true), true)
  assert.equal(shouldDealerHit(hand('A', 'A', '5'), true), true)
  assert.equal(shouldDealerHit(hand('A', '6', 'K'), true), false)
  assert.equal(shouldDealerHit(hand('5', 'A'), true), true)
  assert.equal(shouldDealerHit(hand('A', '7'), true), false)
})

test('engine validates finite, positive, integral bets and bankrolls', () => {
  const initial = game([player('one', 100)], [])
  for (const amount of [NaN, Infinity, 0, 10.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(errorCode(placeBet(initial, 'one', amount)), 'INVALID_BET_AMOUNT')
  }
  assert.equal(errorCode(placeBet(initial, 'one', 9)), 'BET_BELOW_MINIMUM')
  assert.equal(errorCode(placeBet(initial, 'one', 101)), 'INSUFFICIENT_CHIPS')

  const invalid = { ...initial, players: [{ ...initial.players[0], chips: NaN, currentBet: NaN }] }
  assert.deepEqual(validateGameState(invalid).errors.map(error => error.code), ['INVALID_CHIPS', 'INVALID_BET_AMOUNT'])
  assert.equal(validateGameState({ ...initial, phase: 'lobby', players: [] }).valid, true)
})

test('engine completes a settled round while skipping an eliminated seat and reshuffling at the cut card', () => {
  const initial = game([player('out', 0), player('in', 100)], ['K', 'Q', '8', '9'], 0.05)
  const wagered = state(placeBet(initial, 'in', 10))
  const dealing = state(startRound(wagered))
  assert.equal(dealing.phase, 'dealing')
  assert.deepEqual(dealing.dealerHand, [])

  const playing = state(dealInitialCards(dealing))
  assert.equal(playing.phase, 'playing')
  assert.equal(playing.currentPlayerIndex, 1)
  assert.deepEqual(playing.players[0].hand, [])
  assert.equal(playing.players[1].hand.length, 2)
  assert.equal(playing.shoe.cards.length, 48)
  assert.equal(playing.shoe.needsReshuffle, true)
  const dealerTurn = state(advanceTurn(state(playerStand(playing, 'in'))))
  const pendingResults = state(playDealerTurn(dealerTurn))
  assert.equal(errorCode(prepareNextRound(pendingResults)), 'ROUND_NOT_SETTLED')

  const settled = state(settleRound(pendingResults))
  assert.equal(settled.players[1].chips, 110)
  assert.equal(errorCode(settleRound(settled)), 'ROUND_ALREADY_SETTLED')
  assert.equal(initial.players[1].chips, 100)
  const next = state(prepareNextRound(settled))
  assert.equal(next.phase, 'betting')
  assert.equal(next.roundNumber, 2)
  assert.equal(next.currentPlayerIndex, 1)
  assert.equal(next.roundSettled, false)
  assert.equal(next.shoe.cards.length, 52)
  assert.equal(next.shoe.needsReshuffle, false)
  assert.deepEqual(next.shoe.discardPile, [])
})

test('engine settles an all-bust round even when the dealer remains below 17', () => {
  const initial = game([player('one', 100), player('out', 0)], ['K', 'Q', '7', '8', '3'])
  const wagered = state(placeBet(initial, 'one', 10))
  const dealing = state(startRound(wagered))
  const playing = state(dealInitialCards(dealing))
  const busted = state(playerHit(playing, 'one'))
  const dealerTurn = state(advanceTurn(busted))
  const results = state(playDealerTurn(dealerTurn))
  assert.equal(calculateHandValue(results.dealerHand), 15)
  assert.equal(results.shoe.cards.length, busted.shoe.cards.length)
  const settled = state(settleRound(results))
  assert.equal(settled.players[0].status, 'lost')
  assert.equal(settled.players[0].chips, 90)
  assert.equal(validateGameState(settled).valid, true)
})

test('dealing moves directly past a natural and validation uses the shared soft-17 rule', () => {
  const initial = game([player('one', 100)], ['A', 'K', 'A', '6', 'K'])
  initial.rules.dealerHitsSoft17 = true
  const wagered = state(placeBet(initial, 'one', 10))
  const dealing = state(startRound(wagered))
  const dealt = state(dealInitialCards(dealing))
  assert.equal(dealt.phase, 'dealer-turn')
  assert.equal(validateGameState({ ...dealt, phase: 'results', dealerRevealed: true }).valid, false)
  const results = state(playDealerTurn(dealt))
  assert.equal(results.dealerHand.length, 3)
  assert.equal(calculateHandValue(results.dealerHand), 17)
  assert.equal(state(settleRound(results)).players[0].chips, 115)
})

function bet(timestamp: number, result: BetHistoryEntry['result'], isBlackjack = result === 'blackjack'): BetHistoryEntry {
  const outcome = result === 'lost' ? 'lose' : result === 'push' ? 'push' : 'win'
  const payout = calculatePayout(10, outcome, isBlackjack)
  return {
    id: String(timestamp),
    playerId: 'one',
    playerName: 'One',
    roomId: 'TEST',
    roundNumber: 1,
    betAmount: 10,
    result,
    payout,
    profit: payout - 10,
    playerHandValue: isBlackjack ? 21 : 17,
    dealerHandValue: isBlackjack && result === 'push' ? 21 : 18,
    timestamp,
    isBlackjack
  }
}

test('analytics counts consecutive outcomes, orders bets by timestamp and includes pushed naturals', () => {
  const history = [bet(4, 'blackjack'), bet(1, 'push', true), bet(5, 'won'), bet(2, 'lost'), bet(3, 'won')]
  const stats = calculatePlayerStatistics(history, 'one')
  assert.ok(stats)
  assert.equal(stats.currentStreak, 3)
  assert.equal(stats.longestWinStreak, 3)
  assert.equal(stats.firstBet, 1)
  assert.equal(stats.lastBet, 5)
  assert.equal(stats.blackjacks, 2)
  assert.equal(stats.wins, 3)
  assert.equal(stats.pushes, 1)
  assert.equal(calculatePlayerStatistics([...history, bet(6, 'lost'), bet(7, 'lost')], 'one')?.currentStreak, -2)
  assert.equal(calculatePlayerStatistics([...history, bet(6, 'push')], 'one')?.currentStreak, 0)
})

test('daily analytics sorts calendar days before formatting them', ({ mock }) => {
  mock.method(Date.prototype, 'toLocaleDateString', function (this: Date) {
    return new Intl.DateTimeFormat('en-GB').format(this)
  })

  const jan15 = new Date(2026, 0, 15, 12).getTime()
  const jan5 = new Date(2026, 0, 5, 12).getTime()
  const dec25 = new Date(2025, 11, 25, 12).getTime()
  const dec5 = new Date(2025, 11, 5, 12).getTime()
  const days = aggregateStatsByDay([
    bet(jan15, 'won'),
    bet(jan5, 'won'),
    bet(dec25, 'lost'),
    bet(dec5, 'push'),
    bet(dec5 + 3600_000, 'blackjack')
  ])
  assert.deepEqual(days.map(day => [day.date, day.totalBets]), [
    ['05/12/2025', 2],
    ['25/12/2025', 1],
    ['05/01/2026', 1],
    ['15/01/2026', 1]
  ])
})
