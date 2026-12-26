import {
  calculateHandValue,
  calculatePayout,
  createDeck,
  determineWinner,
  isBlackjack,
  shouldDealerHit,
} from './gameLogic.ts'
import type { AppGameState, AppPlayer, BetHistoryEntry, Card } from './types.ts'

export interface TableConfig {
  roomId: string
  players: AppPlayer[]
  phase: 'lobby' | 'betting'
  maxPlayers: number
  isOnline: boolean
  startingChips: number
  minBet: number
}

export type TableAction =
  | { type: 'bet'; amount: number }
  | { type: 'start' | 'hit' | 'stand' | 'next-round' | 'deal' | 'dealer' | 'skip' | 'resume-betting' }

export class TableActionError extends Error {}
class EmptyDeckError extends Error {}

interface TableTransition {
  game: AppGameState
  entries: BetHistoryEntry[]
}

export function createTable(config: TableConfig): AppGameState {
  const { players, phase, maxPlayers, isOnline, startingChips, minBet } = config
  if (
    !Number.isSafeInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > (isOnline ? 8 : 4) ||
    !Number.isSafeInteger(startingChips) || startingChips < 1 ||
    !Number.isSafeInteger(minBet) || minBet < 1 || minBet > startingChips ||
    players.length < (phase === 'lobby' ? 1 : 2) || players.length > maxPlayers
  ) {
    throw new TableActionError('Choose a valid player count, starting balance and minimum bet.')
  }

  return {
    ...config,
    deck: createDeck(),
    currentPlayerIndex: 0,
    dealerHand: [],
    dealerRevealed: false,
    roundNumber: 1,
  }
}

const hasBet = (player: AppPlayer) => player.currentBet > 0
const needsBet = (player: AppPlayer) => player.status === 'waiting' && !hasBet(player)
const canPlay = (player: AppPlayer) => player.status === 'playing'

export function canPlaceMinimumBet(player: AppPlayer, minBet: number): boolean {
  return !player.inactive && player.chips >= minBet
}

function finishBettingTurn(game: AppGameState, players: AppPlayer[]): AppGameState {
  const next = players.findIndex(needsBet)
  if (next >= 0) return { ...game, players, currentPlayerIndex: next }
  if (players.some(hasBet)) return { ...game, players, phase: 'dealing' }
  if (game.isOnline && players.some(player => canPlaceMinimumBet(player, game.minBet))) {
    return { ...game, players, phase: 'waiting-for-players' }
  }

  return { ...game, players, phase: 'game-over' }
}

function resetBettingStatus(game: AppGameState, player: AppPlayer): AppPlayer {
  return { ...player, status: canPlaceMinimumBet(player, game.minBet) ? 'waiting' : 'lost' }
}

function finishPlayingTurn(game: AppGameState, players: AppPlayer[]): AppGameState {
  const next = players.findIndex(canPlay)
  if (next >= 0) return { ...game, players, currentPlayerIndex: next }

  return { ...game, players, phase: 'dealer-turn' }
}

function deal(game: AppGameState): AppGameState {
  const deck = [...game.deck]
  const players = game.players.map((player) => {
    if (!hasBet(player)) return player

    const hand = [draw(deck), draw(deck)]
    return {
      ...player,
      hand,
      status: isBlackjack(hand) ? 'blackjack' as const : 'playing' as const,
    }
  })
  const dealerHand = [draw(deck), draw(deck)]
  const dealt = { ...game, players, dealerHand, deck, phase: 'playing' as const }

  return isBlackjack(dealerHand)
    ? { ...dealt, phase: 'dealer-turn' }
    : finishPlayingTurn(dealt, players)
}

function draw(deck: Card[]): Card {
  const card = deck.pop()
  if (!card) throw new EmptyDeckError()
  return card
}

function settleRound(game: AppGameState, refund = false): TableTransition {
  const deck = [...game.deck]
  const dealerHand = [...game.dealerHand]
  const hasLiveHand = game.players.some((player) => hasBet(player) && player.status !== 'bust' && !isBlackjack(player.hand))
  if (!refund && hasLiveHand) {
    while (shouldDealerHit(dealerHand)) dealerHand.push(draw(deck))
  }

  const timestamp = Date.now()
  const dealerHandValue = calculateHandValue(dealerHand)
  const entries: BetHistoryEntry[] = []
  const players = game.players.map((player) => {
    if (!hasBet(player)) return player

    const outcome = refund ? 'push' : determineWinner(player.hand, dealerHand)
    const natural = isBlackjack(player.hand)
    const payout = calculatePayout(player.currentBet, outcome, natural)
    const result: BetHistoryEntry['result'] = outcome === 'push' ? 'push' : outcome === 'lose' ? 'lost' : natural ? 'blackjack' : 'won'

    entries.push({
      id: `${game.roomId}-${game.roundNumber}-${player.id}`,
      playerId: player.id,
      playerName: player.name,
      roomId: game.roomId,
      roundNumber: game.roundNumber,
      betAmount: player.currentBet,
      result,
      payout,
      profit: payout - player.currentBet,
      playerHandValue: calculateHandValue(player.hand),
      dealerHandValue,
      timestamp,
      isBlackjack: natural,
    })

    return { ...player, chips: player.chips + payout, status: result }
  })

  return {
    game: {
      ...game,
      players,
      deck,
      dealerHand,
      dealerRevealed: true,
      phase: 'results',
      roundNotice: refund ? 'The deck ran out. All wagers were refunded.' : undefined,
    },
    entries,
  }
}

function nextRound(game: AppGameState): AppGameState {
  const players = game.players.map((player) => ({
    ...resetBettingStatus(game, player),
    hand: [],
    currentBet: 0,
  }))
  const first = players.findIndex(needsBet)
  if (first < 0) return { ...game, phase: 'game-over' }

  return {
    ...game,
    players,
    deck: createDeck(),
    currentPlayerIndex: first,
    dealerHand: [],
    dealerRevealed: false,
    roundNumber: game.roundNumber + 1,
    roundNotice: undefined,
    phase: 'betting',
  }
}

export function advanceTable(game: AppGameState, action: TableAction, actorId?: string): TableTransition {
  try {
    return transitionTable(game, action, actorId)
  } catch (error) {
    if (!(error instanceof EmptyDeckError)) throw error
    return settleRound(game, true)
  }
}

function transitionTable(game: AppGameState, action: TableAction, actorId?: string): TableTransition {
  const active = game.players[game.currentPlayerIndex]
  const actor = actorId ? game.players.find((player) => player.id === actorId) : undefined
  const replaceActive = (updated: AppPlayer) => game.players.map((player, index) => (
    index === game.currentPlayerIndex ? updated : player
  ))

  switch (action.type) {
    case 'start': {
      const first = game.players.findIndex((player) => !player.inactive)
      if (game.phase === 'lobby' && actor && !actor.inactive && game.players.filter((player) => !player.inactive).length >= 2) {
        return { game: { ...game, phase: 'betting', currentPlayerIndex: first }, entries: [] }
      }
      break
    }
    case 'bet': {
      if (game.phase !== 'betting' || !actor || actor.inactive || actor !== active || !needsBet(active)) break

      const { amount } = action
      if (!Number.isSafeInteger(amount) || amount < game.minBet || amount > active.chips) {
        throw new TableActionError(`Choose a wager between ${game.minBet} and ${active.chips} chips.`)
      }
      const players = replaceActive({ ...active, currentBet: amount, chips: active.chips - amount })
      return { game: finishBettingTurn(game, players), entries: [] }
    }
    case 'hit': {
      if (game.phase !== 'playing' || !actor || actor.inactive || actor !== active || !canPlay(active)) break

      const deck = [...game.deck]
      const hand = [...active.hand, draw(deck)]
      const value = calculateHandValue(hand)
      const status = value > 21 ? 'bust' : value === 21 ? 'standing' : 'playing'
      const players = replaceActive({ ...active, hand, status })
      return { game: finishPlayingTurn({ ...game, deck }, players), entries: [] }
    }
    case 'stand':
      if (game.phase === 'playing' && actor && !actor.inactive && actor === active && canPlay(active)) {
        const players = replaceActive({ ...active, status: 'standing' })
        return { game: finishPlayingTurn(game, players), entries: [] }
      }
      break
    case 'next-round':
      if (game.phase === 'results' && actor && !actor.inactive) {
        return { game: nextRound(game), entries: [] }
      }
      break
    case 'deal':
      if (game.phase === 'dealing') return { game: deal(game), entries: [] }
      break
    case 'dealer':
      if (game.phase === 'dealer-turn') return settleRound(game)
      break
    case 'resume-betting': {
      if (game.phase !== 'waiting-for-players') break

      const players = game.players.map(player => resetBettingStatus(game, player))
      return { game: finishBettingTurn({ ...game, phase: 'betting' }, players), entries: [] }
    }
    case 'skip':
      if (!active || (actorId && active.id !== actorId)) break

      if (game.phase === 'betting' && needsBet(active)) {
        return { game: finishBettingTurn(game, replaceActive({ ...active, status: 'lost' })), entries: [] }
      }
      if (game.phase === 'playing' && canPlay(active)) {
        return { game: finishPlayingTurn(game, replaceActive({ ...active, status: 'standing' })), entries: [] }
      }
      break
  }

  throw new TableActionError('That action is unavailable in the current phase or turn.')
}
