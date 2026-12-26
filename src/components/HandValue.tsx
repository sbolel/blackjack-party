import { calculateHandValues } from '@/lib/gameLogic'
import type { Card } from '@/lib/types'
import { cn } from '@/lib/utils'

interface HandValueProps {
  hand: Card[]
  className?: string
}

export function HandValue({ hand, className }: HandValueProps) {
  if (hand.length === 0) return null

  const { low, high } = calculateHandValues(hand)
  const totals = low === high ? String(high) : `${low} / ${high}`

  return (
    <p className={cn('text-sm', className)}>
      Hand value:{' '}
      <span className="font-mono font-bold">
        {low !== high && <span className="sr-only">{low} or {high}</span>}
        <span aria-hidden={low !== high || undefined}>{totals}</span>
      </span>
      {high > 21 && <span className="ml-1 text-xs font-bold">(Bust)</span>}
    </p>
  )
}
