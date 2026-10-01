import { useLayoutEffect, useRef, useState } from 'react'
import { formatMonth } from '@/domain/budgetMonth'
import { formatEur } from '@/domain/money'
import type { MonthSpending } from '@/domain/trends'
import { cn } from '@/lib/utils'

const HEIGHT = 168
const PAD = { top: 8, right: 4, bottom: 22, left: 4 }
const BAR_MAX = 24
const RADIUS = 4

/**
 * Dépenses mois par mois face au budget de dépenses de chaque mois. Le mois affiché est en
 * avant ; un appui sur une colonne l'affiche.
 */
export function TrendChart({
  data,
  month,
  current,
  onSelect,
}: {
  data: MonthSpending[]
  /** Mois affiché dans l'app. */
  month: string
  /** Mois civil en cours : sa colonne est partielle. */
  current: string
  onSelect: (month: string) => void
}) {
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = wrapper.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const top = Math.max(...data.map((d) => Math.max(d.spent, d.budget)), 1) * 1.1
  const innerW = Math.max(width - PAD.left - PAD.right, 0)
  const innerH = HEIGHT - PAD.top - PAD.bottom
  const band = innerW / Math.max(data.length, 1)
  const bar = Math.min(BAR_MAX, band * 0.6)
  const cx = (i: number) => PAD.left + band * (i + 0.5)
  const y = (cents: number) => PAD.top + innerH - (Math.max(cents, 0) / top) * innerH
  // Libellés de mois un sur deux quand la place manque ; celui du mois affiché toujours.
  const every = band < 34 ? 2 : 1
  const selected = data.findIndex((d) => d.month === month)
  const shown = hover ?? selected
  const tip = shown >= 0 ? data[shown] : null

  return (
    <div>
      <div className="mb-2 flex items-center gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-foreground" aria-hidden /> Dépenses
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 border-t border-dashed border-muted-foreground" aria-hidden /> Budget de dépenses
        </span>
      </div>
      <div ref={wrapper} className="relative">
        {width > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={`Dépenses des ${data.length} derniers mois`}
            className="block touch-pan-y"
            onPointerLeave={() => setHover(null)}
          >
            <line x1={PAD.left} x2={width - PAD.right} y1={y(0)} y2={y(0)} className="stroke-border" />
            {data.map((d, i) => {
              const h = y(0) - y(d.spent)
              const x = cx(i) - bar / 2
              const r = Math.min(RADIUS, h)
              const active = i === selected
              return (
                <g key={d.month}>
                  {h > 0 && (
                    <path
                      d={`M${x},${y(0)} V${y(d.spent) + r} Q${x},${y(d.spent)} ${x + r},${y(d.spent)} H${x + bar - r} Q${x + bar},${y(d.spent)} ${x + bar},${y(d.spent) + r} V${y(0)} Z`}
                      className={cn(
                        'transition-colors',
                        active ? 'fill-foreground' : hover === i ? 'fill-muted-foreground' : 'fill-muted-foreground/40',
                        d.month === current && !active && 'fill-muted-foreground/25',
                      )}
                    />
                  )}
                  {d.budget > 0 && (
                    <line
                      x1={cx(i) - band * 0.42}
                      x2={cx(i) + band * 0.42}
                      y1={y(d.budget)}
                      y2={y(d.budget)}
                      strokeDasharray="3 3"
                      className="stroke-muted-foreground"
                    />
                  )}
                  {(active || (data.length - 1 - i) % every === 0) && (
                    <text
                      x={cx(i)}
                      y={HEIGHT - 6}
                      textAnchor="middle"
                      className={cn('text-[10px]', active ? 'fill-foreground' : 'fill-muted-foreground')}
                    >
                      {shortMonth(d.month)}
                    </text>
                  )}
                  {/* Zone d'appui plus large que la colonne. */}
                  <rect
                    x={cx(i) - band / 2}
                    y={PAD.top}
                    width={band}
                    height={innerH + PAD.bottom}
                    fill="transparent"
                    className="cursor-pointer"
                    onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(i)}
                    onClick={() => onSelect(d.month)}
                  >
                    <title>{formatMonth(d.month)}</title>
                  </rect>
                </g>
              )
            })}
          </svg>
        )}
      </div>
      {tip && (
        <p className="mt-2 flex flex-wrap items-baseline gap-x-3 text-xs text-muted-foreground">
          <span className="text-foreground">
            {formatMonth(tip.month)}
            {tip.month === current && ' · en cours'}
          </span>
          <span>
            <span className="num amount text-foreground">{formatEur(tip.spent)}</span> dépensés
          </span>
          {tip.budget > 0 && (
            <span>
              {tip.spent > tip.budget ? (
                <span className="text-loss">
                  <span className="num amount">{formatEur(tip.spent - tip.budget)}</span> au-dessus du budget
                </span>
              ) : (
                <>
                  <span className="num amount">{formatEur(tip.budget - tip.spent)}</span> sous le budget
                </>
              )}
            </span>
          )}
        </p>
      )}
    </div>
  )
}

function shortMonth(month: string): string {
  return new Date(`${month}-01T00:00:00Z`)
    .toLocaleDateString('fr-FR', { month: 'short', timeZone: 'UTC' })
    .replace('.', '')
}
