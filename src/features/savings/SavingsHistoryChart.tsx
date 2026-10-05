import { useLayoutEffect, useRef, useState } from 'react'
import { formatMonth } from '@/domain/budgetMonth'
import { formatEur } from '@/domain/money'
import type { SavingsPoint } from '@/domain/trends'
import { cn } from '@/lib/utils'

const HEIGHT = 168
const PAD = { top: 8, right: 4, bottom: 22, left: 4 }
const BAR_MAX = 24
const RADIUS = 4
/** Écart entre deux segments empilés, dans la couleur du fond. */
const GAP = 2

/** Couleurs des deux séries : bleu pour les livrets, vert d'eau pour les placements (validées en clair et en sombre). */
const SERIES = {
  livret: { label: 'Livrets', color: 'var(--cat-blue)' },
  pea: { label: 'Placements, investi', color: 'var(--cat-aqua)' },
} as const

/** Épargne réelle en fin de mois : solde des livrets et sommes investies sur les placements, empilés. */
export function SavingsHistoryChart({ data }: { data: SavingsPoint[] }) {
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

  const total = (p: SavingsPoint) => Math.max(p.livret ?? 0, 0) + Math.max(p.pea, 0)
  const top = Math.max(...data.map(total), 1) * 1.05
  const innerW = Math.max(width - PAD.left - PAD.right, 0)
  const innerH = HEIGHT - PAD.top - PAD.bottom
  const band = innerW / Math.max(data.length, 1)
  const bar = Math.min(BAR_MAX, band * 0.6)
  const cx = (i: number) => PAD.left + band * (i + 0.5)
  const h = (cents: number) => (Math.max(cents, 0) / top) * innerH
  const base = PAD.top + innerH
  const every = band < 34 ? 2 : 1
  const shown = hover ?? data.length - 1
  const tip = data[shown]

  return (
    <div>
      <div ref={wrapper} className="relative">
        {width > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label="Épargne en fin de mois, livrets et placements"
            className="block touch-pan-y"
            onPointerLeave={() => setHover(null)}
          >
            <line x1={PAD.left} x2={width - PAD.right} y1={base} y2={base} className="stroke-border" />
            {data.map((p, i) => {
              const x = cx(i) - bar / 2
              const livretH = h(p.livret ?? 0)
              const peaH = h(p.pea)
              // Les placements, au-dessus, portent l'arrondi ; un écart sépare les deux segments.
              const peaBottom = base - livretH - (livretH > 0 && peaH > 0 ? GAP : 0)
              return (
                <g key={p.month} className={cn('transition-opacity', hover !== null && hover !== i && 'opacity-50')}>
                  {livretH > 0 && (
                    <path d={column(x, base, bar, livretH, peaH > 0 ? 0 : RADIUS)} style={{ fill: SERIES.livret.color }} />
                  )}
                  {peaH > 0 && <path d={column(x, peaBottom, bar, peaH, RADIUS)} style={{ fill: SERIES.pea.color }} />}
                  {(i === data.length - 1 || (data.length - 1 - i) % every === 0) && (
                    <text x={cx(i)} y={HEIGHT - 6} textAnchor="middle" className="fill-muted-foreground text-[10px]">
                      {shortMonth(p.month)}
                    </text>
                  )}
                  <rect
                    x={cx(i) - band / 2}
                    y={PAD.top}
                    width={band}
                    height={innerH + PAD.bottom}
                    fill="transparent"
                    onPointerEnter={() => setHover(i)}
                    onPointerDown={() => setHover(i)}
                  >
                    <title>{formatMonth(p.month)}</title>
                  </rect>
                </g>
              )
            })}
          </svg>
        )}
      </div>
      {/* Légende et lecture du mois survolé (le dernier par défaut) : les valeurs ne reposent jamais sur la couleur seule. */}
      {tip && (
        <dl className="mt-2 grid grid-cols-[auto_1fr_auto] items-baseline gap-x-2 gap-y-1 text-xs">
          <dt className="col-span-3 text-muted-foreground">Fin {formatMonth(tip.month).toLowerCase()}</dt>
          {(['livret', 'pea'] as const).map((key) => (
            <div key={key} className="contents">
              <span className="size-2.5 self-center rounded-sm" style={{ backgroundColor: SERIES[key].color }} aria-hidden />
              <dt className="text-muted-foreground">{SERIES[key].label}</dt>
              <dd className="num amount text-right">{tip[key] === null ? '—' : formatEur(tip[key])}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

/** Colonne de hauteur `height` posée sur `bottom`, coins supérieurs arrondis de `radius`. */
function column(x: number, bottom: number, width: number, height: number, radius: number): string {
  const r = Math.min(radius, height, width / 2)
  const topY = bottom - height
  return `M${x},${bottom} V${topY + r} Q${x},${topY} ${x + r},${topY} H${x + width - r} Q${x + width},${topY} ${x + width},${topY + r} V${bottom} Z`
}

function shortMonth(month: string): string {
  return new Date(`${month}-01T00:00:00Z`)
    .toLocaleDateString('fr-FR', { month: 'short', timeZone: 'UTC' })
    .replace('.', '')
}
