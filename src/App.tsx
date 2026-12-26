import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ChartLine, SignOut, WifiHigh } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { GameTable3D } from './components/GameTable3D'
import { PlayerCard } from './components/PlayerCard'
import { GameControls } from './components/GameControls'
import { GameSetup } from './components/GameSetup'
import { LobbyWaiting } from './components/LobbyWaiting'
import { Button } from './components/ui/button'
import { Badge } from './components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './components/ui/dialog'
import { createRoom, joinRoom, RoomRequestError, useGameSync } from './hooks/useGameSync'
import type { RoomConnection } from './hooks/useGameSync'
import { readStored, writeStored } from './lib/browserStorage'
import { createPlayer, generateRoomId } from './lib/gameLogic'
import { advanceTable, canPlaceMinimumBet, createTable, TableActionError } from './lib/table'
import type { TableAction } from './lib/table'
import type { CreateRoomRequest, RoomActionType, RoomSession, RoomSessionResponse } from './lib/roomProtocol'
import type { AppGameState, BetHistoryEntry } from './lib/types'

const AnalyticsDashboard = lazy(async () => {
  const { AnalyticsDashboard } = await import('./components/AnalyticsDashboard')
  return { default: AnalyticsDashboard }
})

const LOCAL_TABLE_KEY = 'blackjack:local-table:v1'
const LOCAL_HISTORY_KEY = 'blackjack:local-history:v1'
const ROOM_SESSION_KEY = 'blackjack:room-session:v1'

interface LocalTable {
  game: AppGameState
  drafts: Record<string, number>
}

interface LocalSettings {
  numPlayers: number
  playerNames: string[]
  startingChips: number
  minBet: number
}

function restoreLocalTable() {
  const saved = readStored<LocalTable>('sessionStorage', LOCAL_TABLE_KEY)
  if (saved?.game?.isOnline === false && Array.isArray(saved.game.players) && Array.isArray(saved.game.deck) && saved.drafts) {
    return saved
  }
  return null
}

function restoreRoomSession() {
  const session = readStored<RoomSession>('sessionStorage', ROOM_SESSION_KEY)
  return typeof session?.roomId === 'string' && typeof session.token === 'string' && session.token ? session : null
}

function restoreHistory() {
  const history = readStored<BetHistoryEntry[]>('localStorage', LOCAL_HISTORY_KEY)
  return Array.isArray(history) ? history : []
}

function failureMessage(error: unknown, fallback: string) {
  return error instanceof RoomRequestError || error instanceof TableActionError ? error.message : fallback
}

function App() {
  const [localTable, setLocalTable] = useState(restoreLocalTable)
  const localTableRef = useRef(localTable)
  const [localHistory, setLocalHistory] = useState(restoreHistory)
  const localHistoryRef = useRef(localHistory)
  const [session, setSession] = useState<RoomConnection | null>(restoreRoomSession)
  const [analyticsPlayer, setAnalyticsPlayer] = useState<string | null>(null)
  const [onlineDraft, setOnlineDraft] = useState<{ roomId: string; round: number; amount: number }>()
  const [setupPending, setSetupPending] = useState(false)
  const setupRequest = useRef(false)
  const [setupError, setSetupError] = useState<string>()

  const clearRoom = useCallback((message?: string) => {
    writeStored('sessionStorage', ROOM_SESSION_KEY, null)
    setSession(null)
    setAnalyticsPlayer(null)
    setOnlineDraft(undefined)
    setSetupError(message)
  }, [])
  const { room, connectionError, pending, sendAction, leave } = useGameSync(session, clearRoom)

  const updateLocalTable = useCallback((table: LocalTable | null) => {
    localTableRef.current = table
    writeStored('sessionStorage', LOCAL_TABLE_KEY, table)
    setLocalTable(table)
  }, [])

  const localAction = useCallback((action: TableAction, actorId?: string) => {
    const current = localTableRef.current
    if (!current) return

    try {
      const { game, entries } = advanceTable(current.game, action, actorId)
      if (entries.length) {
        const entriesById = [...localHistoryRef.current, ...restoreHistory(), ...entries].map((entry) => [entry.id, entry] as const)
        const history = [...new Map(entriesById).values()]
        localHistoryRef.current = history
        writeStored('localStorage', LOCAL_HISTORY_KEY, history)
        setLocalHistory(history)
      }
      const drafts = action.type === 'bet' && actorId
        ? { ...current.drafts, [actorId]: action.amount }
        : current.drafts
      updateLocalTable({ game, drafts })
    } catch (error) {
      toast.error(failureMessage(error, 'Unable to update the table.'))
    }
  }, [updateLocalTable])

  const localPhase = localTable?.game.phase
  const localRoomId = localTable?.game.roomId
  const localRound = localTable?.game.roundNumber
  useEffect(() => {
    if (session || (localPhase !== 'dealing' && localPhase !== 'dealer-turn')) return

    const timer = window.setTimeout(() => {
      const current = localTableRef.current?.game
      if (current?.roomId !== localRoomId || current?.roundNumber !== localRound || current?.phase !== localPhase) return

      localAction({ type: localPhase === 'dealing' ? 'deal' : 'dealer' })
    }, localPhase === 'dealing' ? 500 : 1200)

    return () => window.clearTimeout(timer)
  }, [localPhase, localRoomId, localRound, session, localAction])

  function startLocalGame(config: LocalSettings) {
    if (setupRequest.current) return

    const { playerNames, numPlayers, startingChips, minBet } = config
    if (playerNames.length !== numPlayers || playerNames.some((name) => !name.trim() || name.trim().length > 15)) {
      toast.error('Give each seat a name between 1 and 15 characters.')
      return
    }

    try {
      const game = createTable({
        roomId: generateRoomId(),
        players: playerNames.map((name) => ({ ...createPlayer(name.trim(), startingChips), hand: [] })),
        phase: 'betting',
        isOnline: false,
        maxPlayers: numPlayers,
        startingChips,
        minBet,
      })
      setSetupError(undefined)
      updateLocalTable({ game, drafts: {} })
    } catch (error) {
      toast.error(failureMessage(error, 'Unable to start the local game.'))
    }
  }

  async function openRoom(operation: () => Promise<RoomSessionResponse>) {
    if (setupRequest.current) return

    setupRequest.current = true
    setSetupPending(true)
    setSetupError(undefined)
    try {
      const { token, room } = await operation()
      const connection = { token, roomId: room.game.roomId }
      writeStored('sessionStorage', ROOM_SESSION_KEY, connection)
      updateLocalTable(null)
      setSession({ ...connection, initialRoom: room })
    } catch (error) {
      setSetupError(failureMessage(error, 'Unable to connect to the room service. Try again.'))
    } finally {
      setupRequest.current = false
      setSetupPending(false)
    }
  }

  async function roomAction(action: RoomActionType, amount?: number) {
    try {
      await sendAction(action, amount)
    } catch (error) {
      toast.error(failureMessage(error, 'Unable to send the action. Try again.'))
    }
  }

  async function leaveGame() {
    if (session) {
      try {
        if (await leave()) clearRoom()
      } catch {
        clearRoom('You left this tab. The room service did not confirm the departure, so the seat will time out.')
      }
      return
    }

    setAnalyticsPlayer(null)
    updateLocalTable(null)
  }

  const game = session ? room?.game : localTable?.game
  if (!game) {
    if (session) {
      return (
        <div className="grid min-h-dvh place-items-center p-6">
          <div className="space-y-4 text-center">
            <p role="status">{connectionError ?? 'Reconnecting to your room…'}</p>
            <Button variant="outline" onClick={() => { void leaveGame() }} disabled={pending}>Return to Menu</Button>
          </div>
        </div>
      )
    }

    return (
      <GameSetup
        onStartLocal={startLocalGame}
        onCreateOnline={(config: CreateRoomRequest) => { void openRoom(() => createRoom(config)) }}
        onJoinOnline={(roomId, playerName) => { void openRoom(() => joinRoom(roomId, { playerName })) }}
        isOnlinePending={setupPending}
        onlineError={setupError}
      />
    )
  }

  if (room && game.phase === 'lobby') {
    return (
      <>
        {connectionError && <p role="status" className="p-2 text-center text-sm">{connectionError}</p>}
        <LobbyWaiting
          roomId={game.roomId}
          roomName={room.roomName}
          players={game.players.filter((player) => !player.inactive)}
          maxPlayers={game.maxPlayers}
          isHost={room.isHost}
          pending={pending}
          onStartGame={() => { void roomAction('start') }}
          onLeave={() => { void leaveGame() }}
        />
      </>
    )
  }

  if (analyticsPlayer) {
    return (
      <Suspense fallback={<p role="status" className="p-6 text-center">Loading analytics…</p>}>
        <AnalyticsDashboard
          history={session ? room?.history ?? [] : localHistory}
          currentPlayerId={analyticsPlayer}
          onClose={() => setAnalyticsPlayer(null)}
        />
      </Suspense>
    )
  }

  const bettingPaused = game.phase === 'waiting-for-players'
  const activePlayer = bettingPaused ? undefined : game.players[game.currentPlayerIndex]
  const currentPlayer = session ? game.players.find((player) => player.id === room?.playerId) : activePlayer
  const isActivePlayer = !!currentPlayer && currentPlayer.id === activePlayer?.id && !currentPlayer.inactive
  const canPlay = isActivePlayer && currentPlayer?.status === 'playing'
  const activeDraft = onlineDraft?.roomId === game.roomId && onlineDraft.round === game.roundNumber
    ? onlineDraft.amount
    : undefined
  const draft = session ? activeDraft : localTable?.drafts[currentPlayer?.id ?? '']
  const betAmount = Math.max(game.minBet, Math.min(currentPlayer?.chips ?? game.minBet, draft ?? game.minBet))

  const changeBetAmount = (amount: number) => {
    if (!currentPlayer || !isActivePlayer) return

    if (session) {
      setOnlineDraft({ roomId: game.roomId, round: game.roundNumber, amount })
      return
    }

    const current = localTableRef.current
    if (!current || current.game.players[current.game.currentPlayerIndex]?.id !== currentPlayer.id) return

    updateLocalTable({ ...current, drafts: { ...current.drafts, [currentPlayer.id]: amount } })
  }

  function play(action: RoomActionType, amount?: number) {
    if (session) {
      void roomAction(action, amount)
    } else if (action !== 'start') {
      localAction(action === 'bet' ? { type: action, amount: amount ?? betAmount } : { type: action }, currentPlayer?.id)
    }
  }

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b border-border bg-card">
        <div className="container mx-auto flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold sm:text-3xl" style={{ fontFamily: "'Playfair Display', serif" }}>
                Blackjack Party
              </h1>
              {session && (
                <Badge variant="secondary" className="flex items-center gap-1">
                  <WifiHigh size={14} weight="bold" />
                  Online
                </Badge>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              Round {game.roundNumber}{session && ` • Room ${game.roomId}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <Button variant="outline" onClick={() => currentPlayer && setAnalyticsPlayer(currentPlayer.id)} disabled={!currentPlayer}>
              <ChartLine size={18} weight="bold" />
              Analytics
            </Button>
            <Button variant="outline" onClick={() => { void leaveGame() }} disabled={pending}>
              <SignOut size={18} weight="bold" />
              Leave Game
            </Button>
          </div>
        </div>
      </header>

      {connectionError && <p role="status" className="p-2 text-center text-sm">{connectionError}</p>}

      <main className="mx-auto max-w-screen-2xl p-3 sm:p-6">
        {game.roundNotice && <p role="status" className="mb-4 rounded-md border border-border p-3 text-center">{game.roundNotice}</p>}
        <div className="mb-4 min-h-64 overflow-hidden rounded-lg border border-border bg-card sm:mb-6 sm:min-h-96">
          <GameTable3D
            players={game.players}
            dealerHand={game.dealerHand}
            dealerRevealed={game.dealerRevealed}
            currentPlayerId={activePlayer?.id ?? ''}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          {currentPlayer && (
            <div className="min-w-0 lg:col-start-2 lg:row-start-1">
              <GameControls
                onBet={(amount) => play('bet', amount)}
                onHit={() => play('hit')}
                onStand={() => play('stand')}
                onNextRound={() => play('next-round')}
                phase={game.phase}
                isActivePlayer={isActivePlayer}
                canPlay={canPlay}
                canStartNextRound={!session || !!room?.isHost}
                currentPlayerName={activePlayer?.name ?? ''}
                currentBet={currentPlayer.currentBet}
                availableChips={currentPlayer.chips}
                minBet={game.minBet}
                betAmount={betAmount}
                onBetAmountChange={changeBetAmount}
                pending={pending}
              />
            </div>
          )}

          <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:col-start-1 lg:row-start-1">
            {game.players.map((player) => (
              <PlayerCard
                key={player.id}
                player={player}
                isActive={player.id === activePlayer?.id}
                waitingForReconnect={bettingPaused && canPlaceMinimumBet(player, game.minBet)}
              />
            ))}
          </div>
        </div>
      </main>

      <Dialog open={game.phase === 'game-over'} onOpenChange={(open) => { if (!open) void leaveGame() }}>
        <DialogContent onInteractOutside={(event) => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Game Over</DialogTitle>
            <DialogDescription>No players can place the minimum bet.</DialogDescription>
          </DialogHeader>
          <Button onClick={() => { void leaveGame() }} disabled={pending} className="w-full">
            Return to Menu
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default App
