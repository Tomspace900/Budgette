import { useLayoutEffect, useRef, useState } from 'react'
import { formatMonth } from '@/domain/budgetMonth'
import { formatEur } from '@/domain/money'
import type { ProjectionPoint } from '@/domain/projection'

const HEIGHT = 220
const PAD = { top: 20, right: 12, bottom: 22, left: 12 }
/** Largeur du libellé « Aujourd'hui » et de la moitié du repère suivant, en pixels. */
const TODAY_LABEL_WIDTH = 90

/** Valeur projetée des placements face aux versements cumulés ; l'écart entre les deux est le gain. */
export function ProjectionChart({ points }: { points: ProjectionPoint[] }) {
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = wrapper.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const last = points.length - 1
  const top = Math.max(...points.map((p) => Math.max(p.value, p.contributed)), 1) * 1.08
  const innerW = Math.max(width - PAD.left - PAD.right, 0)
  const innerH = HEIGHT - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (i / last) * innerW
  const y = (cents: number) => PAD.top + innerH - (cents / top) * innerH
  const line = (key: 'value' | 'contributed') =>
    points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${y(p[key])}`).join(' ')
  // Surface entre les deux courbes : le gain.
  const gainArea = `${line('value')} ${points
    .map((_, i) => `L${x(last - i)},${y(points[last - i].contributed)}`)
    .join(' ')} Z`

  const years = last / 12
  const step = years <= 5 ? 1 : years <= 10 ? 2 : 5
  // « Aujourd'hui » est long : les repères trop proches de lui sont omis plutôt que superposés.
  const ticks = Array.from({ length: Math.floor(years / step) + 1 }, (_, k) => k * step).filter(
    (year) => year === 0 || x(year * 12) - x(0) >= TODAY_LABEL_WIDTH,
  )

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const i = Math.round(((e.clientX - rect.left - PAD.left) / innerW) * last)
    setHoverIndex(Math.min(Math.max(i, 0), last))
  }
  // L'horizon peut raccourcir pendant un survol.
  const hoverAt = hoverIndex === null ? null : Math.min(hoverIndex, last)
  const hover = hoverAt === null ? null : points[hoverAt]
  const end = points[last]

  return (
    <div>
      <div className="mb-2 flex items-center gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full bg-foreground" aria-hidden /> Valeur projetée
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 border-t border-dashed border-muted-foreground" aria-hidden />{' '}
          Versements cumulés
        </span>
      </div>
      <div ref={wrapper} className="relative">
        {width > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={`Projection des placements : ${formatEur(end.value)} pour ${formatEur(end.contributed)} versés en ${formatMonth(end.month).toLowerCase()}`}
            className="block touch-none"
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHoverIndex(null)}
          >
            <line x1={PAD.left} x2={width - PAD.right} y1={y(0)} y2={y(0)} className="stroke-border" />
            <path d={gainArea} className="fill-foreground/[0.06]" />
            <path
              d={line('contributed')}
              fill="none"
              strokeDasharray="3 4"
              className="stroke-muted-foreground/70"
            />
            <path
              d={line('value')}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              className="stroke-foreground"
            />
            <circle
              cx={x(last)}
              cy={y(end.value)}
              r={4}
              strokeWidth={2}
              className="fill-foreground stroke-card"
            />
            {ticks.map((year) => (
              <text
                key={year}
                x={x(year * 12)}
                y={HEIGHT - 6}
                textAnchor={year === 0 ? 'start' : year * 12 === last ? 'end' : 'middle'}
                className="num fill-muted-foreground text-[10px]"
              >
                {year === 0 ? "Aujourd'hui" : `${year} an${year > 1 ? 's' : ''}`}
              </text>
            ))}
            {hover && hoverAt !== null && (
              <>
                <line x1={x(hoverAt)} x2={x(hoverAt)} y1={PAD.top} y2={y(0)} className="stroke-ring" />
                <circle
                  cx={x(hoverAt)}
                  cy={y(hover.value)}
                  r={4}
                  strokeWidth={2}
                  className="fill-foreground stroke-card"
                />
                <circle
                  cx={x(hoverAt)}
                  cy={y(hover.contributed)}
                  r={3}
                  strokeWidth={2}
                  className="fill-muted-foreground stroke-card"
                />
              </>
            )}
          </svg>
        )}
        {hover && hoverAt !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 w-44 rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg"
            style={{ left: Math.min(Math.max(x(hoverAt) - 88, 0), Math.max(width - 176, 0)) }}
          >
            <p className="mb-1 text-muted-foreground">{formatMonth(hover.month)}</p>
            {(
              [
                ['Valeur', hover.value],
                ['Versé', hover.contributed],
                ['Gains', hover.value - hover.contributed],
              ] as const
            ).map(([label, cents]) => (
              <p key={label} className="flex justify-between gap-3">
                <span className="text-muted-foreground">{label}</span>
                <span className="num amount">{formatEur(cents)}</span>
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
