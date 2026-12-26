import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { ChipButton } from '@/components/ChipButton'
import { Cards, HandPalm, Plus, Minus } from '@phosphor-icons/react'
import type { AppGameState } from '@/lib/types'

interface GameControlsProps {
  onHit: () => void
  onStand: () => void
  onBet: (amount: number) => void
  onNextRound: () => void
  onBetAmountChange: (amount: number) => void
  phase: AppGameState['phase']
  isActivePlayer: boolean
  canPlay: boolean
  canStartNextRound: boolean
  pending?: boolean
  currentPlayerName: string
  currentBet: number
  betAmount: number
  availableChips: number
  minBet: number
}

export function GameControls({
  onHit,
  onStand,
  onBet,
  onNextRound,
  onBetAmountChange,
  phase,
  isActivePlayer,
  canPlay,
  canStartNextRound,
  pending = false,
  currentPlayerName,
  currentBet,
  betAmount,
  availableChips,
  minBet
}: GameControlsProps) {
  const maxBet = Math.floor(availableChips)
  const canBet = phase === 'betting' && isActivePlayer && currentBet === 0 && maxBet >= minBet
  const visibleBet = Math.min(maxBet, Math.max(minBet, betAmount))
  const adjustBet = (amount: number) => onBetAmountChange(Math.min(maxBet, Math.max(minBet, amount)))
  const adjustment = minBet * 5
  const quickBetAmounts = [minBet, minBet * 5, minBet * 10, minBet * 20]
  const turnName = currentPlayerName || 'the next player'

  let status = ''
  switch (phase) {
    case 'betting':
      if (canBet) status = `${turnName}, place your bet.`
      else if (currentBet > 0) status = 'Bet placed. Waiting for the other players.'
      else if (isActivePlayer) status = 'You do not have enough chips for the minimum bet.'
      else status = `Waiting for ${turnName} to bet.`
      break
    case 'dealing':
      status = 'Dealing cards...'
      break
    case 'playing':
      if (canPlay) status = `It is ${turnName}’s turn.`
      else if (isActivePlayer) status = 'Turn complete. Moving to the next player.'
      else status = `Waiting for ${turnName}.`
      break
    case 'dealer-turn':
      status = 'Dealer is playing...'
      break
    case 'results':
      status = canStartNextRound ? 'Round complete.' : 'Round complete. Waiting for the host.'
      break
    case 'waiting-for-players':
      status = 'Betting is paused until a player with enough chips reconnects.'
      break
    case 'lobby':
      status = 'Waiting to start...'
      break
    case 'game-over':
      status = 'Game Over'
      break
  }

  return (
    <section className="min-w-0 bg-card border border-border rounded-lg p-4 sm:p-6 space-y-4" aria-label="Game controls" aria-busy={pending}>
      <p className="text-sm text-muted-foreground" role="status">{status}</p>

      {canBet && (
        <>
          <h2 className="text-lg font-semibold">Place Your Bet</h2>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Bet Amount</span>
              <span className="font-mono font-bold text-xl">{visibleBet}</span>
            </div>
            {maxBet > minBet ? (
              <Slider
                value={[visibleBet]}
                onValueChange={([amount]) => adjustBet(amount)}
                min={minBet}
                max={maxBet}
                step={1}
                disabled={pending}
                thumbLabel="Bet amount in chips"
                className="w-full"
              />
            ) : <p className="text-sm text-muted-foreground">Only the minimum bet fits your balance.</p>}
            <div className="flex flex-wrap gap-2 justify-center">
              {quickBetAmounts.filter(amount => amount <= maxBet).map(amount => (
                <ChipButton
                  key={amount}
                  value={amount}
                  onClick={() => adjustBet(amount)}
                  color={visibleBet === amount ? 'gold' : 'secondary'}
                  aria-pressed={visibleBet === amount}
                  disabled={pending}
                  className="size-12 sm:size-14"
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => adjustBet(visibleBet - adjustment)}
                disabled={pending || visibleBet <= minBet}
                aria-label={`Decrease bet by up to ${adjustment} chips`}
                className="min-h-11 min-w-11"
              >
                <Minus weight="bold" aria-hidden />
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => adjustBet(visibleBet + adjustment)}
                disabled={pending || visibleBet >= maxBet}
                aria-label={`Increase bet by up to ${adjustment} chips`}
                className="min-h-11 min-w-11"
              >
                <Plus weight="bold" aria-hidden />
              </Button>
              <Button variant="outline" size="sm" onClick={() => adjustBet(minBet)} disabled={pending} className="flex-1 min-h-11">
                Min
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => adjustBet(Math.floor(maxBet / 2))}
                disabled={pending || Math.floor(maxBet / 2) < minBet}
                className="flex-1 min-h-11"
              >
                Half
              </Button>
              <Button variant="outline" size="sm" onClick={() => adjustBet(maxBet)} disabled={pending} className="flex-1 min-h-11">
                Max
              </Button>
            </div>
          </div>
          <Button onClick={() => onBet(visibleBet)} disabled={pending} className="w-full" size="lg">
            Confirm Bet
          </Button>
        </>
      )}

      {phase === 'playing' && canPlay && (
        <>
          <h2 className="text-lg font-semibold">Your Turn</h2>
          <div className="grid grid-cols-2 gap-4">
            <Button onClick={onHit} disabled={pending} size="lg" className="h-20">
              <Cards size={24} weight="bold" aria-hidden />
              Hit
            </Button>
            <Button onClick={onStand} disabled={pending} variant="secondary" size="lg" className="h-20">
              <HandPalm size={24} weight="bold" aria-hidden />
              Stand
            </Button>
          </div>
        </>
      )}

      {phase === 'results' && canStartNextRound && (
        <Button onClick={onNextRound} disabled={pending} size="lg" className="w-full">
          Next Round
        </Button>
      )}
    </section>
  )
}
