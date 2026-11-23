import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import type { LineResult } from '@/domain/budget'
import { ENVELOPE_COLORS } from '@/domain/sankey'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'

const wholeEur = new Intl.NumberFormat('fr-FR', {
  maximumFractionDigits: 0,
})

function compactAmount(cents: number): string {
  return wholeEur.format(Math.round(cents / 100))
}

/**
 * Réel vs Prévu en barres divergentes autour d'un axe central 0 € :
 * écart favorable à droite (`--gain`), défavorable à gauche (`--loss`, ou `--warn` en attente).
 */
export function VarianceList({
  activeLines,
  idleLines,
  envelopeIds,
  live,
  onSelect,
}: {
  activeLines: LineResult[]
  idleLines: LineResult[]
  envelopeIds: string[]
  live: boolean
  onSelect: (title: string, transactions: Transaction[]) => void
}) {
  const [quietOpen, setQuietOpen] = useState(false)
  const maxGap = Math.max(...activeLines.map((l) => Math.abs(l.actual - l.target)), 1)

  const dotColor = (line: LineResult): string => {
    if (line.group === 'income') return 'var(--gain)'
    if (line.group === 'savings') return 'var(--cat-aqua)'
    const envIndex = envelopeIds.indexOf(line.id)
    if (envIndex >= 0) return ENVELOPE_COLORS[envIndex % ENVELOPE_COLORS.length]
    return 'var(--cat-blue)'
  }

  return (
    <section className="space-y-3.5 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Réel vs Prévu</h2>
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-loss" aria-hidden />
            Défavorable
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-gain" aria-hidden />
            Favorable
          </span>
        </div>
      </div>

      <ul className="space-y-1 text-xs">
        {activeLines.map((line) => {
          const gap = line.actual - line.target
          const wantsMore = line.group === 'income' || line.group === 'savings'
          const favorable = wantsMore ? gap > 0 : gap < 0
          const unfavorable = wantsMore ? gap < 0 : gap > 0
          const pending = live && wantsMore && line.actual === 0 && line.target > 0
          const barPct = gap === 0 ? 0 : Math.max((Math.abs(gap) / maxGap) * 100, 4)

          return (
            <li key={line.id}>
              <button
                type="button"
                onClick={() => onSelect(line.name, line.transactions)}
                className={cn(
                  'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent/60 active:scale-[0.995] sm:grid-cols-[minmax(0,11.5rem)_1fr_minmax(8rem,auto)]',
                  gap === 0 && 'opacity-75',
                )}
              >
                {/* Nom + pastille couleur + badges */}
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: dotColor(line) }}
                    aria-hidden
                  />
                  <span className="truncate font-medium text-foreground">{line.name}</span>
                  {line.yearly && (
                    <span className="num shrink-0 rounded bg-secondary px-1 py-0.5 text-[10px] text-muted-foreground">
                      1/12
                    </span>
                  )}
                  {line.group === 'savings' && (
                    <span className="shrink-0 rounded bg-secondary px-1 py-0.5 text-[10px] text-muted-foreground">
                      Épargne
                    </span>
                  )}
                </span>

                {/* Barre divergente autour de l'axe central 0 € */}
                <span
                  className="col-span-2 row-start-2 flex h-4 items-center sm:col-span-1 sm:col-start-2 sm:row-start-1"
                  aria-hidden
                >
                  <span className="flex w-1/2 justify-end pr-0.5">
                    {unfavorable && (
                      <span
                        className={cn('h-2.5 rounded-l-full', pending ? 'bg-warn/75' : 'bg-loss')}
                        style={{ width: `${barPct}%` }}
                      />
                    )}
                  </span>
                  <span className="flex h-4 w-px shrink-0 items-center justify-center bg-border">
                    {gap === 0 && <span className="size-2 shrink-0 rounded-full bg-gain" />}
                  </span>
                  <span className="w-1/2 pl-0.5">
                    {favorable && (
                      <span className="block h-2.5 rounded-r-full bg-gain" style={{ width: `${barPct}%` }} />
                    )}
                  </span>
                </span>

                {/* Écart signé + réel / prévu */}
                <span className="num whitespace-nowrap text-right">
                  <Amount
                    cents={gap}
                    sign
                    className={cn(
                      'font-medium',
                      gap === 0
                        ? 'text-muted-foreground'
                        : favorable
                          ? 'text-gain'
                          : pending
                            ? 'text-warn'
                            : 'text-loss',
                    )}
                  />
                  <span className="ml-1.5 text-[11px] text-muted-foreground">
                    {compactAmount(line.actual)}/{compactAmount(line.target)}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {idleLines.length > 0 && (
        <div className="border-t pt-2">
          <button
            type="button"
            aria-expanded={quietOpen}
            onClick={() => setQuietOpen((v) => !v)}
            className="flex min-h-9 w-full items-center justify-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>
              {idleLines.length} poste{idleLines.length > 1 ? 's' : ''} sans prévu ni mouvement
            </span>
            <ChevronDown className={cn('size-3.5 transition-transform', quietOpen && 'rotate-180')} aria-hidden />
          </button>
          {quietOpen && (
            <p className="px-2 pb-1 text-center text-xs text-muted-foreground">
              {idleLines.map((l) => l.name).join(', ')}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
