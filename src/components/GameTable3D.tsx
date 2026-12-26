import type { AppPlayer, Card } from '@/lib/types'
import { getCardSymbol, getCardColor } from '@/lib/gameLogic'
import { Badge } from './ui/badge'
import { HandValue } from './HandValue'

interface GameTable3DProps {
  players: AppPlayer[]
  dealerHand: Card[]
  dealerRevealed: boolean
  currentPlayerId?: string
}

const cardSize = 'w-10 h-14 sm:w-14 sm:h-20 shrink-0 rounded-md border-2 shadow-lg'
const spokenRanks: Record<string, string> = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' }

function PlayingCard({ card, delay }: { card?: Card; delay: number }) {
  if (!card) {
    return (
      <li>
        <div role="img" aria-label="Face-down card" className={`${cardSize} bg-blue-900 border-gold flex items-center justify-center`}>
          <span aria-hidden className="text-gold text-xs sm:text-sm font-bold">♠♥♣♦</span>
        </div>
      </li>
    )
  }

  const symbol = getCardSymbol(card.suit)
  const color = getCardColor(card.suit)

  return (
    <li>
      <div
        role="img"
        aria-label={`${spokenRanks[card.rank] ?? card.rank} of ${card.suit}`}
        className={`${cardSize} bg-white border-gray-300 flex flex-col items-start p-1 font-bold motion-safe:animate-[deal-card_300ms_ease-out_both]`}
        style={{ color, animationDelay: `${delay}s` }}
      >
        <span aria-hidden className="text-xs sm:text-sm leading-none">{card.rank}</span>
        <span aria-hidden className="self-center m-auto text-xl sm:text-3xl leading-none">{symbol}</span>
      </div>
    </li>
  )
}

function TableHand({ cards, concealed = false }: { cards: Card[]; concealed?: boolean }) {
  if (cards.length === 0) return null
  const visibleCards = concealed ? cards.slice(0, 1) : cards

  return (
    <>
      <ul className="flex flex-wrap items-center justify-center gap-1 sm:gap-2" aria-label="Cards">
        {visibleCards.map((card, index) => (
          <PlayingCard key={`${card.id}-${index}`} card={card} delay={Math.min(index * 0.08, 0.25)} />
        ))}
        {concealed && <PlayingCard delay={0} />}
      </ul>
      {!concealed && <HandValue hand={cards} className="text-white" />}
    </>
  )
}

export function GameTable3D({ players, dealerHand, dealerRevealed, currentPlayerId }: GameTable3DProps) {
  return (
    <section aria-label="Blackjack table" className="relative isolate min-w-0 h-full rounded-lg p-3 sm:p-6 bg-green-950 text-white">
      <div
        aria-hidden
        className="absolute inset-0 -z-10 rounded-lg bg-gradient-to-br from-green-800 via-green-900 to-green-950"
      />
      <div aria-hidden className="pointer-events-none absolute top-1/2 left-1/2 -translate-1/2 -z-10 w-[65%] h-[44%] rounded-[50%] border-4 border-gold/30 [transform:perspective(600px)_rotateX(38deg)]" />

      <div className="flex flex-col justify-center gap-4 sm:gap-8 h-full">
        <section aria-label="Dealer" className="flex flex-col items-center gap-2 p-2">
          <Badge variant="secondary" className="shadow-lg">DEALER</Badge>
          <TableHand cards={dealerHand} concealed={!dealerRevealed} />
        </section>

        <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-4">
          {players.map(player => {
            const isCurrentPlayer = player.id === currentPlayerId

            return (
              <section
                key={player.id}
                aria-label={player.name}
                aria-current={isCurrentPlayer ? 'true' : undefined}
                className={`flex min-w-0 flex-col items-center gap-2 rounded-lg border p-2 sm:p-3 ${
                  isCurrentPlayer ? 'bg-gold/25 border-gold shadow-lg' : 'bg-black/25 border-white/30'
                }`}
              >
                <Badge variant={isCurrentPlayer ? 'default' : 'outline'} className="max-w-full shadow-md">
                  <span className="truncate">{player.name}</span>
                </Badge>
                <TableHand cards={player.hand} />
              </section>
            )
          })}
        </div>
      </div>
    </section>
  )
}
