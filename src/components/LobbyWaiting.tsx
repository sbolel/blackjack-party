import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Copy, SignOut, Play, Users } from '@phosphor-icons/react'
import type { AppPlayer } from '@/lib/types'
import { useState } from 'react'

interface LobbyWaitingProps {
  roomId: string
  roomName: string
  players: AppPlayer[]
  maxPlayers: number
  isHost: boolean
  pending?: boolean
  onStartGame: () => void
  onLeave: () => void
}

export function LobbyWaiting({
  roomId,
  roomName,
  players,
  maxPlayers,
  isHost,
  pending = false,
  onStartGame,
  onLeave
}: LobbyWaitingProps) {
  const [copyMessage, setCopyMessage] = useState('')

  async function copyRoomCode() {
    try {
      await navigator.clipboard.writeText(roomId)
      setCopyMessage('Room code copied to clipboard.')
    } catch {
      setCopyMessage('Could not copy the room code. Select it and copy it manually.')
    }
  }

  const canStart = players.length >= 2

  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4 sm:p-6">
      <Card className="w-full max-w-3xl p-4 sm:p-8">
        <div className="space-y-6">
          <div className="text-center">
            <h1 className="text-3xl sm:text-4xl font-bold mb-2 wrap-anywhere">
              {roomName}
            </h1>
            <p className="text-muted-foreground">
              Waiting for players to join...
            </p>
          </div>

          <div className="bg-muted rounded-lg p-3 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm text-muted-foreground mb-1">Room Code</p>
                <p className="text-2xl sm:text-3xl font-mono font-bold tracking-wider select-all">{roomId}</p>
              </div>
              <Button onClick={copyRoomCode} variant="outline" className="min-h-11">
                <Copy size={18} weight="bold" aria-hidden />
                Copy Code
              </Button>
            </div>
            <p role="status" className="text-sm">{copyMessage}</p>

            <div className="flex flex-wrap items-center gap-2" role="status">
              <Users size={20} className="text-muted-foreground" weight="bold" aria-hidden />
              <span className="text-sm text-muted-foreground">
                {players.length} / {maxPlayers} players
              </span>
              <Badge variant={canStart ? 'default' : 'secondary'} className="ml-auto">
                {canStart ? 'Ready to Start' : 'Need More Players'}
              </Badge>
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-lg font-semibold">Players in Lobby</h2>
            <div className="grid gap-3">
              {players.map((player, index) => (
                <Card key={player.id} className="p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-3">
                      <div className="size-10 shrink-0 rounded-full bg-primary flex items-center justify-center" aria-hidden>
                        <span className="text-primary-foreground font-bold">
                          {player.name.charAt(0).toUpperCase()}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold wrap-anywhere">{player.name}</p>
                        <p className="text-sm text-muted-foreground">
                          {index === 0 ? 'Host' : 'Player'}
                        </p>
                      </div>
                    </div>
                    <Badge variant="secondary">Ready</Badge>
                  </div>
                </Card>
              ))}
              
              {Array.from({ length: maxPlayers - players.length }).map((_, index) => (
                <Card key={`empty-${index}`} className="p-4 border-dashed opacity-50">
                  <div className="flex items-center gap-3">
                    <div className="size-10 shrink-0 rounded-full border-2 border-dashed border-muted-foreground flex items-center justify-center">
                      <Users size={20} className="text-muted-foreground" aria-hidden />
                    </div>
                    <p className="text-muted-foreground">Waiting for player...</p>
                  </div>
                </Card>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <Button
              onClick={onLeave}
              variant="outline"
              size="lg"
              className="flex-1"
              disabled={pending}
            >
              <SignOut size={20} weight="bold" aria-hidden />
              Leave Room
            </Button>
            
            {isHost && (
              <Button
                onClick={onStartGame}
                variant="default"
                size="lg"
                className="flex-1"
                disabled={!canStart || pending}
              >
                <Play size={20} weight="fill" aria-hidden />
                Start Game
              </Button>
            )}
          </div>

          {!isHost && (
            <p className="text-center text-sm text-muted-foreground">
              Waiting for host to start the game...
            </p>
          )}
        </div>
      </Card>
    </main>
  )
}
