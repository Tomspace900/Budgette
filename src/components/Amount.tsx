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
        'num whitespace-nowrap',
        tone === 'muted' && 'text-muted-foreground',
        tone === 'auto' && cents > 0 && 'text-gain',
        className,
      )}
    >
      {/* `|| 0` : un total vide changé de signe fait -0, qui s'afficherait « -0,00 ». */}
      {formatEur(cents || 0, { sign })}
    </span>
  )
}
