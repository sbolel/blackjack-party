import type { AppGameState, BetHistoryEntry } from './types.ts'

export interface CreateRoomRequest {
  roomName: string
  playerName: string
  maxPlayers: number
  startingChips: number
  minBet: number
}

export interface JoinRoomRequest {
  playerName: string
}

export type RoomActionType = 'start' | 'bet' | 'hit' | 'stand' | 'next-round'

export interface RoomActionRequest {
  version: number
  action: RoomActionType
  amount?: number
}

export interface RoomView {
  version: number
  roomName: string
  playerId: string
  isHost: boolean
  game: Omit<AppGameState, 'deck'>
  history: BetHistoryEntry[]
}

export interface RoomSessionResponse {
  token: string
  room: RoomView
}

export interface RoomSession {
  roomId: string
  token: string
}
