import type { GameState } from './types.ts'
import { calculateHandValue, isBust, shouldDealerHit } from './gameLogic.ts'

export interface ValidationError {
  code: string
  message: string
  context?: Record<string, unknown>
}

export interface ValidationResult {
  valid: boolean
  errors: ValidationError[]
}

function createError(code: string, message: string, context?: Record<string, unknown>): ValidationError {
  return { code, message, context }
}

function totalCardsInPlay(state: GameState): number {
  let count = 0
  
  count += state.shoe.cards.length
  count += state.shoe.discardPile.length
  count += state.dealerHand.length
  
  for (const player of state.players) {
    count += player.hand.length
  }
  
  return count
}

function getAllCardUUIDs(state: GameState): string[] {
  const uuids: string[] = []
  
  uuids.push(...state.shoe.cards.map(c => c.uuid))
  uuids.push(...state.shoe.discardPile.map(c => c.uuid))
  uuids.push(...state.dealerHand.map(c => c.uuid))
  
  for (const player of state.players) {
    uuids.push(...player.hand.map(c => c.uuid))
  }
  
  return uuids
}

function validateCardConservation(state: GameState): ValidationError[] {
  const errors: ValidationError[] = []
  const expectedTotal = state.shoe.numDecks * 52
  const actualTotal = totalCardsInPlay(state)
  
  if (actualTotal !== expectedTotal) {
    errors.push(createError(
      'CARD_CONSERVATION_VIOLATION',
      `Total cards in play (${actualTotal}) does not match expected (${expectedTotal})`,
      { expected: expectedTotal, actual: actualTotal }
    ))
  }
  
  const uuids = getAllCardUUIDs(state)
  const uniqueUUIDs = new Set(uuids)
  
  if (uuids.length !== uniqueUUIDs.size) {
    const duplicates = uuids.filter((uuid, index) => uuids.indexOf(uuid) !== index)
    errors.push(createError(
      'DUPLICATE_CARDS',
      'Duplicate card UUIDs detected in game state',
      { duplicates: [...new Set(duplicates)] }
    ))
  }
  
  return errors
}

function validateChipInvariants(state: GameState): ValidationError[] {
  const errors: ValidationError[] = []

  if (!Number.isSafeInteger(state.rules.minBet) || state.rules.minBet <= 0 ||
      !Number.isSafeInteger(state.rules.maxBet) || state.rules.maxBet < state.rules.minBet) {
    errors.push(createError('INVALID_BET_LIMITS', 'Table bet limits must be positive integers with minimum at most maximum'))
  }
  
  for (const player of state.players) {
    if (!Number.isSafeInteger(player.chips)) {
      errors.push(createError(
        'INVALID_CHIPS',
        `Player ${player.name} has a non-integer chip count`,
        { playerId: player.id, chips: player.chips }
      ))
    } else if (player.chips < 0) {
      errors.push(createError(
        'NEGATIVE_CHIPS',
        `Player ${player.name} has negative chips`,
        { playerId: player.id, chips: player.chips }
      ))
    }
    
    if (!Number.isSafeInteger(player.currentBet)) {
      errors.push(createError(
        'INVALID_BET_AMOUNT',
        `Player ${player.name} has a non-integer bet`,
        { playerId: player.id, bet: player.currentBet }
      ))
    } else if (player.currentBet < 0) {
      errors.push(createError(
        'NEGATIVE_BET',
        `Player ${player.name} has negative bet`,
        { playerId: player.id, bet: player.currentBet }
      ))
    }
    
    if (player.currentBet > 0 && player.currentBet < state.rules.minBet) {
      errors.push(createError(
        'BET_BELOW_MINIMUM',
        `Player ${player.name} bet below minimum`,
        { playerId: player.id, bet: player.currentBet, minBet: state.rules.minBet }
      ))
    }
    
    if (player.currentBet > state.rules.maxBet) {
      errors.push(createError(
        'BET_ABOVE_MAXIMUM',
        `Player ${player.name} bet above maximum`,
        { playerId: player.id, bet: player.currentBet, maxBet: state.rules.maxBet }
      ))
    }
  }
  
  return errors
}

function validatePhaseConsistency(state: GameState): ValidationError[] {
  const errors: ValidationError[] = []

  if (state.roundSettled && state.phase !== 'results') {
    errors.push(createError('PHASE_CONSISTENCY', 'A settled round must be in the results phase'))
  }
  
  switch (state.phase) {
    case 'lobby':
    case 'betting':
    case 'dealing':
      if (state.dealerHand.length > 0) {
        errors.push(createError('PHASE_CONSISTENCY', `Dealer should not have cards in ${state.phase} phase`))
      }
      for (const player of state.players) {
        if (player.hand.length > 0) {
          errors.push(createError('PHASE_CONSISTENCY', `Player ${player.name} should not have cards in ${state.phase} phase`))
        }
        if (state.phase === 'lobby' && player.currentBet > 0) {
          errors.push(createError('PHASE_CONSISTENCY', `Player ${player.name} should not have bet in lobby phase`))
        }
      }
      break
      
    case 'playing':
    case 'dealer-turn':
    case 'results':
      if (state.dealerHand.length < 2) {
        errors.push(createError('PHASE_CONSISTENCY', `Dealer should have at least 2 cards in ${state.phase} phase`))
      }
      for (const player of state.players) {
        if (player.currentBet > 0 && player.hand.length < 2) {
          errors.push(createError('PHASE_CONSISTENCY', `Player ${player.name} with bet should have at least 2 cards in ${state.phase} phase`))
        }
      }
      if (state.phase === 'results' && !state.dealerRevealed) {
        errors.push(createError('PHASE_CONSISTENCY', 'Dealer cards should be revealed in results phase'))
      }
      break
  }
  
  return errors
}

function validateDealerRules(state: GameState): ValidationError[] {
  if (state.phase !== 'results' || !state.dealerRevealed ||
      !state.players.some(player => player.currentBet > 0 && !isBust(player.hand)) ||
      !shouldDealerHit(state.dealerHand, state.rules.dealerHitsSoft17)) {
    return []
  }

  return [createError(
    'DEALER_RULE_VIOLATION',
    'Dealer should have hit under the table rules',
    { dealerValue: calculateHandValue(state.dealerHand) }
  )]
}

function validatePlayerCount(state: GameState): ValidationError[] {
  const errors: ValidationError[] = []
  
  if (state.players.length > state.maxPlayers) {
    errors.push(createError(
      'TOO_MANY_PLAYERS',
      `Player count (${state.players.length}) exceeds maximum (${state.maxPlayers})`,
      { playerCount: state.players.length, maxPlayers: state.maxPlayers }
    ))
  }
  
  if (state.players.length === 0 && state.phase !== 'lobby') {
    errors.push(createError(
      'NO_PLAYERS',
      'Game has no players outside of lobby phase'
    ))
  }
  
  return errors
}

function validateCurrentPlayer(state: GameState): ValidationError[] {
  const errors: ValidationError[] = []
  const emptyLobby = state.phase === 'lobby' && state.players.length === 0 && state.currentPlayerIndex === 0
  
  if (!Number.isSafeInteger(state.currentPlayerIndex) || state.currentPlayerIndex < 0) {
    errors.push(createError(
      'INVALID_PLAYER_INDEX',
      'Current player index must be a nonnegative integer',
      { currentPlayerIndex: state.currentPlayerIndex }
    ))
  }
  
  if (!emptyLobby && state.currentPlayerIndex >= state.players.length) {
    errors.push(createError(
      'INVALID_PLAYER_INDEX',
      'Current player index is out of bounds',
      { currentPlayerIndex: state.currentPlayerIndex, playerCount: state.players.length }
    ))
  }
  
  return errors
}

export function validateGameState(state: GameState): ValidationResult {
  const errors: ValidationError[] = []
  
  errors.push(...validateCardConservation(state))
  errors.push(...validateChipInvariants(state))
  errors.push(...validatePhaseConsistency(state))
  errors.push(...validateDealerRules(state))
  errors.push(...validatePlayerCount(state))
  errors.push(...validateCurrentPlayer(state))
  
  return {
    valid: errors.length === 0,
    errors
  }
}

export function assertValidGameState(state: GameState): void {
  const result = validateGameState(state)
  if (!result.valid) {
    const errorMessages = result.errors.map(e => `[${e.code}] ${e.message}`).join('\n')
    throw new Error(`Invalid game state:\n${errorMessages}`)
  }
}
