import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Amount } from '@/components/Amount'
import { formatMonth } from '@/domain/budgetMonth'
import { formatEur } from '@/domain/money'
import type { MonthSpending } from '@/domain/trends'
import { cn } from '@/lib/utils'

const HEIGHT = 142
const PAD = { top: 10, right: 6, bottom: 22, left: 6 }
const BAR_MAX = 24
const RADIUS = 3

/**
 * Dépenses mois par mois en barres bicolores face à la ligne de budget continue.
 * Le mois affiché (ou survolé) est détaillé dans l'en-tête ; un appui sur une colonne l'affiche.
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
  /** Mois civil en cours : sa colonne est partielle (hachurée). */
  current: string
  onSelect: (month: string) => void
}) {
  const uid = useId()
  const hatchId = `${uid}-hatch`
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = wrapper.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width)
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [])

  const top = Math.max(...data.map((d) => Math.max(d.spent, d.budget)), 1) * 1.12
  const innerW = Math.max(width - PAD.left - PAD.right, 0)
  const innerH = HEIGHT - PAD.top - PAD.bottom
  const band = innerW / Math.max(data.length, 1)
  const bar = Math.min(BAR_MAX, band * 0.58)
  const cx = (i: number) => PAD.left + band * (i + 0.5)
  const y = (cents: number) => PAD.top + innerH - (Math.max(cents, 0) / top) * innerH
  const y0 = y(0)
  const every = band < 34 ? 2 : 1
  const selected = data.findIndex((d) => d.month === month)
  const shown = hover ?? selected
  const tip = shown >= 0 ? data[shown] : null
  const tipDelta = tip && tip.budget > 0 ? tip.spent - tip.budget : null

  // Segments continus pour la ligne de budget en pointillés (ignore les mois sans budget).
  const budgetSegments: string[][] = []
  let currentSeg: string[] = []
  data.forEach((d, i) => {
    if (d.budget > 0) {
      currentSeg.push(`${cx(i)},${y(d.budget)}`)
    } else if (currentSeg.length > 0) {
      budgetSegments.push(currentSeg)
      currentSeg = []
    }
  })
  if (currentSeg.length > 0) budgetSegments.push(currentSeg)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Dépenses mois par mois</h2>
        {tip && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">
              {formatMonth(tip.month)}
              {tip.month === current && ' · en cours'} ·{' '}
              <Amount cents={tip.spent} className="font-semibold text-foreground" />
              {tip.budget > 0 && (
                <>
                  {' '}
                  / <Amount cents={tip.budget} />
                </>
              )}
            </span>
            {tipDelta !== null && (
              <span
                className={cn(
                  'num rounded-full px-2 py-0.5 font-medium',
                  tipDelta > 0 ? 'bg-loss/15 text-loss' : 'bg-gain/15 text-gain',
                )}
              >
                {formatEur(tipDelta, { sign: true })}
              </span>
            )}
          </div>
        )}
      </div>

      <div ref={wrapper} className="relative">
        {width > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={`Dépenses des ${data.length} derniers mois`}
            className="block select-none touch-pan-y"
            onPointerLeave={() => setHover(null)}
          >
            <defs>
              <pattern
                id={hatchId}
                width={6}
                height={6}
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line x1={0} y1={0} x2={0} y2={6} stroke="var(--card)" strokeWidth={2.2} strokeOpacity={0.5} />
              </pattern>
            </defs>

            <line x1={PAD.left} x2={width - PAD.right} y1={y0} y2={y0} stroke="var(--border)" />

            {data.map((d, i) => {
              const x = cx(i) - bar / 2
              const active = i === selected
              const hovered = hover === i
              const isCurrent = d.month === current
              const overBudget = d.budget > 0 && d.spent > d.budget
              const ySpent = y(d.spent)
              const hTotal = y0 - ySpent

              return (
                <g key={d.month}>
                  {/* Colonne de fond subtile derrière le mois sélectionné ou survolé */}
                  {(active || hovered) && (
                    <rect
                      x={cx(i) - band / 2 + 2}
                      y={4}
                      width={Math.max(band - 4, 0)}
                      height={HEIGHT - 8}
                      rx={6}
                      fill="var(--accent)"
                      fillOpacity={active ? 0.65 : 0.35}
                    />
                  )}

                  {hTotal > 0 &&
                    (overBudget ? (
                      <>
                        {/* Base neutre 0 → budget */}
                        <rect
                          x={x}
                          y={y(d.budget)}
                          width={bar}
                          height={Math.max(y0 - y(d.budget), 0)}
                          rx={1.5}
                          fill="var(--muted-foreground)"
                          fillOpacity={active ? 0.65 : hovered ? 0.48 : 0.35}
                        />
                        {/* Chapeau excédentaire budget → spent en --loss */}
                        <path
                          d={roundedTopRect(x, ySpent, bar, Math.max(y(d.budget) - ySpent + 1.5, 2), RADIUS)}
                          fill="var(--loss)"
                          fillOpacity={active ? 0.95 : hovered ? 0.85 : 0.72}
                        />
                        {isCurrent && (
                          <path
                            d={roundedTopRect(x, ySpent, bar, hTotal, RADIUS)}
                            fill={`url(#${hatchId})`}
                          />
                        )}
                      </>
                    ) : (
                      <>
                        <path
                          d={roundedTopRect(x, ySpent, bar, hTotal, RADIUS)}
                          fill="var(--gain)"
                          fillOpacity={active ? 0.9 : hovered ? 0.65 : 0.42}
                        />
                        {isCurrent && (
                          <path
                            d={roundedTopRect(x, ySpent, bar, hTotal, RADIUS)}
                            fill={`url(#${hatchId})`}
                          />
                        )}
                      </>
                    ))}

                  {(active || (data.length - 1 - i) % every === 0) && (
                    <text
                      x={cx(i)}
                      y={HEIGHT - 6}
                      textAnchor="middle"
                      className={cn(
                        'text-[10px]',
                        active ? 'fill-foreground font-semibold' : 'fill-muted-foreground',
                      )}
                    >
                      {shortMonth(d.month)}
                    </text>
                  )}

                  {/* Zone d'appui plus large que la colonne */}
                  <rect
                    x={cx(i) - band / 2}
                    y={PAD.top}
                    width={band}
                    height={innerH + PAD.bottom}
                    fill="transparent"
                    className="cursor-pointer"
                    onPointerEnter={(e) => {
                      if (e.pointerType === 'mouse') setHover(i)
                    }}
                    onClick={() => onSelect(d.month)}
                  >
                    <title>{formatMonth(d.month)}</title>
                  </rect>
                </g>
              )
            })}

            {/* Ligne de budget continue en pointillés */}
            {budgetSegments.map((pts, idx) =>
              pts.length >= 2 ? (
                <polyline
                  key={idx}
                  points={pts.join(' ')}
                  fill="none"
                  stroke="var(--foreground)"
                  strokeOpacity={0.45}
                  strokeDasharray="3 3"
                  strokeWidth={1.3}
                  className="pointer-events-none"
                />
              ) : null,
            )}
          </svg>
        )}
      </div>
    </div>
  )
}

function roundedTopRect(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, h, w / 2)
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`
}

function shortMonth(month: string): string {
  const raw = new Date(`${month}-01T00:00:00Z`)
    .toLocaleDateString('fr-FR', { month: 'short', timeZone: 'UTC' })
    .replace('.', '')
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}
