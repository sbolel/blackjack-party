import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Users, Play, SignIn, Pencil, Spade, Heart } from '@phosphor-icons/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { readStored, writeStored } from '@/lib/browserStorage'
import type { CreateRoomRequest } from '@/lib/roomProtocol'
import { cn } from '@/lib/utils'

interface GameSetupProps {
  onStartLocal: (config: {
    numPlayers: number
    playerNames: string[]
    startingChips: number
    minBet: number
  }) => void
  onCreateOnline: (config: CreateRoomRequest) => void
  onJoinOnline: (roomId: string, playerName: string) => void
  isOnlinePending: boolean
  onlineError?: string
}

const PLAYER_COUNTS = [2, 3, 4]
const STARTING_CHIPS = [100, 500, 1000, 5000]
const MINIMUM_BETS = [5, 10, 25, 50]
const SETUP_KEY = 'blackjack-party:setup'

interface Preferences {
  mode: 'local' | 'online'
  playerNames: string[]
  localChips: number
  localMinimum: number
  onlineChips: string
  onlineMinimum: string
  maxPlayers: number
  roomName: string
  hostName: string
  guestName: string
}

const defaults: Preferences = {
  mode: 'local',
  playerNames: ['Player 1', 'Player 2'],
  localChips: 500,
  localMinimum: 10,
  onlineChips: '500',
  onlineMinimum: '10',
  maxPlayers: 4,
  roomName: '',
  hostName: '',
  guestName: '',
}

function readPreferences(): Preferences {
  const saved = readStored<Partial<Preferences>>('localStorage', SETUP_KEY)
  if (!saved || typeof saved !== 'object') return defaults

  return {
    mode: saved.mode === 'online' ? 'online' : 'local',
    playerNames: Array.isArray(saved.playerNames) &&
      PLAYER_COUNTS.includes(saved.playerNames.length) &&
      saved.playerNames.every(name => typeof name === 'string' && name.length <= 15)
      ? saved.playerNames
      : defaults.playerNames,
    localChips: STARTING_CHIPS.find(chips => chips === saved.localChips) ?? defaults.localChips,
    localMinimum: MINIMUM_BETS.find(bet => bet === saved.localMinimum) ?? defaults.localMinimum,
    onlineChips: typeof saved.onlineChips === 'string' ? saved.onlineChips : defaults.onlineChips,
    onlineMinimum: typeof saved.onlineMinimum === 'string' ? saved.onlineMinimum : defaults.onlineMinimum,
    maxPlayers: PLAYER_COUNTS.find(count => count === saved.maxPlayers) ?? defaults.maxPlayers,
    roomName: typeof saved.roomName === 'string' ? saved.roomName.slice(0, 30) : '',
    hostName: typeof saved.hostName === 'string' ? saved.hostName.slice(0, 20) : '',
    guestName: typeof saved.guestName === 'string' ? saved.guestName.slice(0, 20) : '',
  }
}

interface PlayerSeatProps {
  index: number
  name: string
  isEditing: boolean
  error?: string
  onEdit: () => void
  onStopEditing: () => void
  onNameChange: (name: string) => void
}

function PlayerSeat({ index, name, isEditing, error, onEdit, onStopEditing, onNameChange }: PlayerSeatProps) {
  const seatNumber = index + 1
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const originalName = useRef(name)
  const seatName = name.trim() || `Player ${seatNumber}`

  return (
    <div className="relative group">
      <div className={cn(
        'relative size-28 sm:size-32 rounded-full border-4 bg-gradient-to-br from-primary/40 to-primary/20',
        'border-gold shadow-[0_0_20px_rgba(205,175,75,0.3)] flex items-center justify-center',
        isEditing && 'ring-4 ring-gold/50'
      )}>
        <div className="absolute -top-2 -left-2 size-8 rounded-full bg-gold text-gold-foreground flex items-center justify-center font-black text-sm border-2 border-gold-foreground/30" aria-hidden>
          {seatNumber}
        </div>
        {isEditing ? (
          <Input
            autoFocus
            value={name}
            aria-label={`Name for seat ${seatNumber}`}
            aria-invalid={!!error}
            aria-describedby={error ? 'local-setup-error' : undefined}
            onChange={event => onNameChange(event.target.value)}
            onBlur={onStopEditing}
            onKeyDown={event => {
              if (!event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === 'Escape')) {
                event.preventDefault()
                if (event.key === 'Escape') onNameChange(originalName.current)
                onStopEditing()
                requestAnimationFrame(() => editButtonRef.current?.focus())
              }
            }}
            className="w-24 h-10 px-1 text-center text-sm font-bold bg-card/90 border-gold"
            maxLength={15}
          />
        ) : (
          <button
            ref={editButtonRef}
            type="button"
            onClick={() => {
              originalName.current = name
              onEdit()
            }}
            aria-label={`Edit ${seatName}, seat ${seatNumber}`}
            className="flex flex-col items-center justify-center gap-1 w-full h-full rounded-full hover:bg-primary/30 focus-visible:ring-2 focus-visible:ring-gold"
          >
            <span className="text-foreground font-bold text-sm text-center px-2 line-clamp-2 break-all">{seatName}</span>
            <Pencil size={16} className="text-gold" weight="bold" aria-hidden />
          </button>
        )}
      </div>
      <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 px-2 py-0.5 bg-muted rounded text-[10px] font-mono text-muted-foreground whitespace-nowrap" aria-hidden>
        SEAT {seatNumber}
      </span>
    </div>
  )
}

function ChipSelector({ label, choices, selected, onChange }: {
  label: string
  choices: number[]
  selected: number
  onChange: (value: number) => void
}) {
  return (
    <fieldset className="min-w-0 text-center">
      <legend className="text-sm font-bold text-gold uppercase tracking-wide mb-3 px-1 mx-auto">{label}</legend>
      <div className="flex gap-2 justify-center flex-wrap">
        {choices.map(value => (
          <button
            key={value}
            type="button"
            onClick={() => onChange(value)}
            aria-pressed={value === selected}
            className={cn(
              'chip-button size-12 sm:size-14 rounded-full text-sm font-black bg-primary text-primary-foreground',
              'focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              value === selected && 'bg-gold text-gold-foreground ring-2 ring-gold/50'
            )}
          >
            {value}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

type FieldError = { form: 'create' | 'join'; field: string; message: string }

export function GameSetup({ onStartLocal, onCreateOnline, onJoinOnline, isOnlinePending, onlineError }: GameSetupProps) {
  const [preferences, setPreferences] = useState(readPreferences)
  const [roomCode, setRoomCode] = useState('')
  const [editingSeat, setEditingSeat] = useState<number | null>(null)
  const [localError, setLocalError] = useState<{ index: number; message: string } | null>(null)
  const [fieldError, setFieldError] = useState<FieldError | null>(null)

  useEffect(() => {
    writeStored('localStorage', SETUP_KEY, preferences)
  }, [preferences])

  function setPreference<Key extends keyof Preferences>(key: Key, value: Preferences[Key]) {
    setPreferences(previous => ({ ...previous, [key]: value }))
  }

  function updatePlayerCount(count: number) {
    setPreference('playerNames', Array.from({ length: count }, (_, i) => preferences.playerNames[i] ?? `Player ${i + 1}`))
    setEditingSeat(null)
    setLocalError(null)
  }

  function updatePlayerName(index: number, name: string) {
    setPreference('playerNames', preferences.playerNames.map((current, i) => i === index ? name : current))
    setLocalError(null)
  }

  function startLocal(event: FormEvent) {
    event.preventDefault()
    if (isOnlinePending) return
    const playerNames = preferences.playerNames.map(name => name.trim())
    const emptySeat = playerNames.findIndex(name => !name)
    if (emptySeat !== -1) {
      setLocalError({ index: emptySeat, message: `Enter a name for seat ${emptySeat + 1}.` })
      setEditingSeat(emptySeat)
      return
    }

    onStartLocal({
      numPlayers: playerNames.length,
      playerNames,
      startingChips: preferences.localChips,
      minBet: preferences.localMinimum,
    })
  }

  function reportError(form: FieldError['form'], field: string, message: string) {
    setFieldError({ form, field, message })
    document.getElementById(field)?.focus()
  }

  function fieldAccessibility(field: string) {
    const invalid = fieldError?.field === field
    return {
      'aria-invalid': invalid,
      'aria-describedby': invalid ? `setup-${fieldError.form}-error` : undefined,
    }
  }

  function changeOnlineField(key: 'roomName' | 'hostName' | 'guestName' | 'onlineChips' | 'onlineMinimum', field: string, value: string) {
    setPreference(key, value)
    if (fieldError?.field === field) setFieldError(null)
  }

  function createRoom(event: FormEvent) {
    event.preventDefault()
    if (isOnlinePending) return
    const roomName = preferences.roomName.trim()
    const playerName = preferences.hostName.trim()
    const startingChips = Number(preferences.onlineChips)
    const minBet = Number(preferences.onlineMinimum)

    if (!roomName) return reportError('create', 'room-name', 'Please enter a room name.')
    if (!playerName) return reportError('create', 'host-name', 'Please enter your name.')
    if (!Number.isInteger(startingChips) || startingChips < 100 || startingChips > 10000) {
      return reportError('create', 'online-chips', 'Starting chips must be a whole number from 100 to 10,000.')
    }
    if (!Number.isInteger(minBet) || minBet < 5 || minBet > 100 || minBet > startingChips) {
      return reportError('create', 'online-minimum', 'The minimum bet must be a whole number from 5 to 100 and at most the starting chips.')
    }

    setFieldError(null)
    onCreateOnline({ roomName, playerName, maxPlayers: preferences.maxPlayers, startingChips, minBet })
  }

  function joinRoom(event: FormEvent) {
    event.preventDefault()
    if (isOnlinePending) return
    const code = roomCode.trim().toUpperCase()
    const playerName = preferences.guestName.trim()
    if (!code) return reportError('join', 'room-code', 'Please enter a room code.')
    if (!/^[A-F0-9]{6}$/.test(code)) return reportError('join', 'room-code', 'Enter the six-character code shown in the lobby.')
    if (!playerName) return reportError('join', 'guest-name', 'Please enter your name.')

    setFieldError(null)
    onJoinOnline(code, playerName)
  }

  return (
    <main className="min-h-screen bg-background relative isolate overflow-hidden">
      <div
        aria-hidden
        className="absolute inset-0 pointer-events-none"
        style={{ backgroundImage: 'radial-gradient(ellipse at 20% 25%, #23764e40, transparent 55%), radial-gradient(ellipse at 80% 18%, #e4965a35, transparent 45%), radial-gradient(ellipse at 58% 65%, #cdaf4b26, transparent 48%)' }}
      />
      <div className="relative w-full max-w-7xl mx-auto px-4 py-8">
        <header className="mb-8 text-center">
          <div className="inline-block max-w-full rounded-2xl bg-gradient-to-b from-gold via-accent to-gold p-1 shadow-[0_0_44px_rgba(205,175,75,0.35)]">
            <div className="bg-background/95 px-4 sm:px-8 py-6 rounded-xl">
              <div className="flex items-center justify-center gap-2 sm:gap-4">
                <Spade className="size-6 sm:size-10 shrink-0 text-foreground" weight="fill" aria-hidden />
                <h1 className="text-[clamp(1.5rem,8vw,4.5rem)] font-bold text-gold uppercase">Blackjack</h1>
                <Heart className="size-6 sm:size-10 shrink-0 text-accent" weight="fill" aria-hidden />
              </div>
              <p className="text-2xl sm:text-3xl font-bold text-gold" style={{ fontFamily: "'Playfair Display', serif" }}>Party</p>
              <p className="text-xs sm:text-sm text-muted-foreground mt-2 uppercase tracking-wide font-mono">
                Experience Casino Blackjack with Immersive 3D Graphics
              </p>
            </div>
          </div>
        </header>

        <Tabs value={preferences.mode} onValueChange={value => {
          if (value === 'local' || value === 'online') {
            setPreference('mode', value)
            setFieldError(null)
          }
        }}>
          <TabsList className="grid w-full max-w-md mx-auto grid-cols-2 h-12 border border-gold/30">
            <TabsTrigger value="local" className="px-1 text-xs sm:text-sm">
              <Users size={18} weight="bold" aria-hidden />
              Local Hot-Seat
            </TabsTrigger>
            <TabsTrigger value="online" className="px-1 text-xs sm:text-sm">
              <Play size={18} weight="fill" aria-hidden />
              Online Multiplayer
            </TabsTrigger>
          </TabsList>

          <TabsContent value="local" className="mt-6">
            <form onSubmit={startLocal} className="rounded-[2rem] sm:rounded-[4rem] border-4 border-gold/40 bg-primary/15 shadow-lg px-3 sm:px-8 py-7 sm:py-10 space-y-7">
              <p className="text-center font-mono text-xs sm:text-sm font-black uppercase tracking-wider text-gold">Blackjack Pays 3 to 2</p>
              <ChipSelector label="Number of Players" choices={PLAYER_COUNTS} selected={preferences.playerNames.length} onChange={updatePlayerCount} />

              <fieldset className="min-w-0">
                <legend className="text-center text-gold font-bold uppercase text-sm mb-4 mx-auto px-1">Player Seats</legend>
                <div className="flex gap-4 sm:gap-6 justify-center flex-wrap">
                  {preferences.playerNames.map((name, index) => (
                    <PlayerSeat
                      key={index}
                      index={index}
                      name={name}
                      isEditing={editingSeat === index}
                      error={localError?.index === index ? localError.message : undefined}
                      onEdit={() => setEditingSeat(index)}
                      onStopEditing={() => setEditingSeat(null)}
                      onNameChange={value => updatePlayerName(index, value)}
                    />
                  ))}
                </div>
                {localError && <p id="local-setup-error" role="alert" className="text-center text-sm mt-4">{localError.message}</p>}
              </fieldset>

              <div className="grid md:grid-cols-2 gap-6 max-w-2xl mx-auto">
                <ChipSelector label="Starting Chips" choices={STARTING_CHIPS} selected={preferences.localChips} onChange={value => setPreference('localChips', value)} />
                <ChipSelector label="Minimum Bet" choices={MINIMUM_BETS} selected={preferences.localMinimum} onChange={value => setPreference('localMinimum', value)} />
              </div>

              <div className="flex justify-center">
                <Button type="submit" size="lg" disabled={isOnlinePending} className="w-full sm:w-auto h-auto py-4 bg-gold text-gold-foreground uppercase tracking-wide shadow-lg">
                  <Play size={20} weight="fill" aria-hidden />
                  Start Local Game
                </Button>
              </div>
            </form>
          </TabsContent>

          <TabsContent value="online" className="mt-6">
            {onlineError && <p role="alert" className="p-3 mb-4 rounded-lg border border-destructive bg-card">{onlineError}</p>}
            <div className="grid md:grid-cols-2 gap-4 sm:gap-8">
              <form noValidate onSubmit={createRoom} className="min-w-0 rounded-3xl bg-card border border-gold/35 p-4 sm:p-6" aria-busy={isOnlinePending}>
                <fieldset disabled={isOnlinePending} className="min-w-0 space-y-4">
                  <legend className="text-2xl font-bold text-gold">Create Room</legend>
                  <div>
                    <label htmlFor="room-name" className="block mb-2 font-bold text-sm">Room Name</label>
                    <Input id="room-name" required maxLength={30} value={preferences.roomName} onChange={event => changeOnlineField('roomName', 'room-name', event.target.value)} {...fieldAccessibility('room-name')} />
                  </div>
                  <div>
                    <label htmlFor="host-name" className="block mb-2 font-bold text-sm">Your Name</label>
                    <Input id="host-name" autoComplete="nickname" required maxLength={20} value={preferences.hostName} onChange={event => changeOnlineField('hostName', 'host-name', event.target.value)} {...fieldAccessibility('host-name')} />
                  </div>
                  <ChipSelector label="Max Players" choices={PLAYER_COUNTS} selected={preferences.maxPlayers} onChange={value => setPreference('maxPlayers', value)} />
                  <div className="grid grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <label htmlFor="online-chips" className="block mb-2 font-bold text-sm">Starting Chips</label>
                      <Input id="online-chips" type="number" required min={100} max={10000} step={1} value={preferences.onlineChips} onChange={event => changeOnlineField('onlineChips', 'online-chips', event.target.value)} {...fieldAccessibility('online-chips')} />
                    </div>
                    <div className="min-w-0">
                      <label htmlFor="online-minimum" className="block mb-2 font-bold text-sm">Minimum Bet</label>
                      <Input id="online-minimum" type="number" required min={5} max={100} step={1} value={preferences.onlineMinimum} onChange={event => changeOnlineField('onlineMinimum', 'online-minimum', event.target.value)} {...fieldAccessibility('online-minimum')} />
                    </div>
                  </div>
                  {fieldError?.form === 'create' && <p id="setup-create-error" role="alert" className="text-sm">{fieldError.message}</p>}
                  <Button type="submit" size="lg" className="w-full bg-gold text-gold-foreground">
                    <Play size={20} weight="fill" aria-hidden />
                    Create Room
                  </Button>
                </fieldset>
              </form>

              <form noValidate onSubmit={joinRoom} className="min-w-0 rounded-3xl bg-card border border-gold/35 p-4 sm:p-6" aria-busy={isOnlinePending}>
                <fieldset disabled={isOnlinePending} className="min-w-0 space-y-4">
                  <legend className="text-2xl font-bold text-gold">Join Room</legend>
                  <div>
                    <label htmlFor="room-code" className="block mb-2 font-bold text-sm">Room Code</label>
                    <Input id="room-code" required autoCapitalize="characters" maxLength={6} value={roomCode} onChange={event => {
                      setRoomCode(event.target.value.toUpperCase())
                      if (fieldError?.field === 'room-code') setFieldError(null)
                    }} {...fieldAccessibility('room-code')} />
                  </div>
                  <div>
                    <label htmlFor="guest-name" className="block mb-2 font-bold text-sm">Your Name</label>
                    <Input id="guest-name" autoComplete="nickname" required maxLength={20} value={preferences.guestName} onChange={event => changeOnlineField('guestName', 'guest-name', event.target.value)} {...fieldAccessibility('guest-name')} />
                  </div>
                  {fieldError?.form === 'join' && <p id="setup-join-error" role="alert" className="text-sm">{fieldError.message}</p>}
                  <Button type="submit" size="lg" className="w-full">
                    <SignIn size={20} weight="bold" aria-hidden />
                    Join Room
                  </Button>
                </fieldset>
              </form>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </main>
  )
}
