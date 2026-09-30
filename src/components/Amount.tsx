import { cn } from '@/lib/utils'
import { formatEur } from '@/domain/money'

interface AmountProps {
  cents: number
  /** Colore les entrées en vert ; les sorties restent neutres. */
  tone?: 'auto' | 'muted' | 'plain'
  sign?: boolean
  className?: string
}

export function Amount({ cents, tone = 'plain', sign, className }: AmountProps) {
  return (
    <span
      className={cn(
        'num amount whitespace-nowrap',
        tone === 'muted' && 'text-muted-foreground',
        tone === 'auto' && cents > 0 && 'text-gain',
        className,
      )}
    >
      {formatEur(cents, { sign })}
    </span>
  )
}
