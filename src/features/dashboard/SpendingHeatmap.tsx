import { useMemo, useState } from 'react'
import { formatMonth } from '@/domain/budgetMonth'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { buildHeatmapDays } from './overviewMetrics'

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'] as const

const wholeEur = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
})

function fmtCompact(cents: number): string {
  return wholeEur.format(Math.round(cents / 100)).replace(/\s/g, '')
}

type HeatmapMode = 'life' | 'all'

function cellTone(spentCents: number, isFuture: boolean): { bg: string; border: string; text: string } {
  if (isFuture) {
    return {
      bg: 'transparent',
      border: 'color-mix(in oklab, var(--border) 60%, transparent)',
      text: 'var(--muted-foreground)',
    }
  }
  const eur = spentCents / 100
  if (eur <= 0) {
    return {
      bg: 'color-mix(in oklab, var(--gain) 8%, transparent)',
      border: 'color-mix(in oklab, var(--gain) 35%, transparent)',
      text: 'var(--gain)',
    }
  }
  if (eur < 30) {
    return {
      bg: 'color-mix(in oklab, var(--warn) 14%, transparent)',
      border: 'color-mix(in oklab, var(--warn) 30%, transparent)',
      text: 'var(--foreground)',
    }
  }
  if (eur < 80) {
    return {
      bg: 'color-mix(in oklab, var(--cat-orange) 26%, transparent)',
      border: 'color-mix(in oklab, var(--cat-orange) 45%, transparent)',
      text: 'var(--foreground)',
    }
  }
  if (eur < 140) {
    return {
      bg: 'color-mix(in oklab, var(--loss) 34%, transparent)',
      border: 'color-mix(in oklab, var(--loss) 55%, transparent)',
      text: 'var(--foreground)',
    }
  }
  return {
    bg: 'color-mix(in oklab, var(--loss) 58%, transparent)',
    border: 'var(--loss)',
    text: 'var(--foreground)',
  }
}

/**
 * Calendrier thermique des dépenses du mois (Lun→Dim).
 * Au clic sur un jour avec opérations, ouvre le tiroir latéral (`DrillSheet`).
 */
export function SpendingHeatmap({
  month,
  lifeTransactions,
  allTransactions,
  today,
  onSelectDay,
}: {
  month: string
  lifeTransactions: Transaction[]
  allTransactions: Transaction[]
  today: string
  onSelectDay: (title: string, transactions: Transaction[]) => void
}) {
  const [mode, setMode] = useState<HeatmapMode>('life')
  const source = mode === 'life' ? lifeTransactions : allTransactions
  const { offset, days } = useMemo(() => buildHeatmapDays(month, source, today), [month, source, today])
  const monthName = formatMonth(month).split(' ')[0]?.toLowerCase() ?? month

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Calendrier des dépenses</h2>
        <div role="group" aria-label="Périmètre du calendrier" className="inline-flex rounded-lg bg-secondary p-0.5 text-xs">
          {(['life', 'all'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                'rounded-md px-2.5 py-1 transition-colors',
                mode === m
                  ? 'bg-card font-medium text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {m === 'life' ? 'Vie courante' : 'Tout'}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1.5">
        {WEEKDAYS.map((day, idx) => (
          <div
            key={day}
            className={cn(
              'pb-0.5 text-center text-[11px]',
              idx >= 4 ? 'text-foreground/75' : 'text-muted-foreground',
            )}
          >
            {day}
          </div>
        ))}

        {Array.from({ length: offset }, (_, i) => (
          <div key={`pad-${i}`} aria-hidden />
        ))}

        {days.map((d) => {
          const tone = cellTone(d.spent, d.isFuture)
          const clickable = d.transactions.length > 0
          const cls = cn(
            'relative flex h-11 flex-col justify-between rounded-lg border px-1.5 py-1 text-left transition-transform duration-150 sm:h-12 sm:px-2',
            d.isFuture && 'opacity-35',
            clickable && 'cursor-pointer hover:scale-[1.03] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          )
          const content = (
            <>
              <span className="num text-[10px] leading-none text-muted-foreground">{d.day}</span>
              {!d.isFuture && (
                <span
                  className="num self-end text-[11px] font-medium leading-none"
                  style={{ color: tone.text }}
                >
                  {d.spent === 0 ? '0 €' : fmtCompact(d.spent)}
                </span>
              )}
            </>
          )
          return clickable ? (
            <button
              key={d.iso}
              type="button"
              onClick={() => onSelectDay(`${d.day} ${monthName}`, d.transactions)}
              className={cls}
              style={{ backgroundColor: tone.bg, borderColor: tone.border }}
            >
              {content}
            </button>
          ) : (
            <div
              key={d.iso}
              className={cls}
              style={{ backgroundColor: tone.bg, borderColor: tone.border }}
            >
              {content}
            </div>
          )
        })}
      </div>
    </div>
  )
}
