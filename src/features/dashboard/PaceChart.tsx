import { useLayoutEffect, useRef, useState } from 'react'
import { formatEur } from '@/domain/money'
import type { Pace } from '@/domain/pace'

const HEIGHT = 200
const PAD = { top: 16, right: 12, bottom: 22, left: 12 }

/** Dépense cumulée en courses et sorties face au rythme idéal (droite de 0 au budget). */
export function PaceChart({ pace, month }: { pace: Pace; month: string }) {
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hoverDay, setHoverDay] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = wrapper.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const { daysInMonth, cumulative, target, refDay, projected } = pace
  const top = Math.max(target, pace.spent, projected ?? 0) * 1.08
  const innerW = Math.max(width - PAD.left - PAD.right, 0)
  const innerH = HEIGHT - PAD.top - PAD.bottom
  // Le jour 0 est le début du mois : la courbe part de zéro.
  const x = (day: number) => PAD.left + (day / daysInMonth) * innerW
  const y = (cents: number) => PAD.top + innerH - (cents / top) * innerH

  const points = [[0, 0], ...cumulative.map((c, i) => [i + 1, c])]
  const path = points.map(([d, c], i) => `${i === 0 ? 'M' : 'L'}${x(d)},${y(c)}`).join(' ')
  const ticks = [1, 8, 15, 22, daysInMonth]
  const over = pace.spent > target

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const day = Math.round(((e.clientX - rect.left - PAD.left) / innerW) * daysInMonth)
    setHoverDay(Math.min(Math.max(day, 1), daysInMonth))
  }

  const hover = hoverDay === null ? null : {
    day: hoverDay,
    actual: hoverDay <= refDay ? cumulative[hoverDay - 1] : null,
    ideal: Math.round((target * hoverDay) / daysInMonth),
  }

  return (
    <div>
      <div className="mb-2 flex items-center gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full bg-foreground" aria-hidden /> Dépensé
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 border-t border-dashed border-muted-foreground" aria-hidden /> Rythme idéal
        </span>
      </div>
      <div ref={wrapper} className="relative">
        {width > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={`Dépense cumulée en courses et sorties : ${formatEur(pace.spent)} sur ${formatEur(target)}`}
            className="block touch-none"
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHoverDay(null)}
          >
            <line x1={PAD.left} x2={width - PAD.right} y1={y(0)} y2={y(0)} className="stroke-border" />
            <line x1={PAD.left} x2={width - PAD.right} y1={y(target)} y2={y(target)} className="stroke-border" />
            <text x={PAD.left} y={y(target) - 5} className="num amount fill-muted-foreground text-[10px]">
              Budget {formatEur(target)}
            </text>
            <line
              x1={x(0)} y1={y(0)} x2={x(daysInMonth)} y2={y(target)}
              className="stroke-muted-foreground/60" strokeDasharray="3 4"
            />
            {projected !== null && refDay < daysInMonth && refDay > 0 && (
              <line
                x1={x(refDay)} y1={y(pace.spent)} x2={x(daysInMonth)} y2={y(projected)}
                className={projected > target ? 'stroke-loss' : 'stroke-muted-foreground'}
                strokeDasharray="1 4" strokeLinecap="round" strokeWidth={2}
              />
            )}
            {refDay > 0 && (
              <>
                <path
                  d={path} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
                  className={over ? 'stroke-loss' : 'stroke-foreground'}
                />
                <circle
                  cx={x(refDay)} cy={y(pace.spent)} r={4} strokeWidth={2}
                  className={over ? 'fill-loss stroke-card' : 'fill-foreground stroke-card'}
                />
              </>
            )}
            {ticks.map((day) => (
              <text
                key={day} x={x(day)} y={HEIGHT - 6}
                textAnchor={day === daysInMonth ? 'end' : day === 1 ? 'start' : 'middle'}
                className="num fill-muted-foreground text-[10px]"
              >
                {day}
              </text>
            ))}
            {hover && (
              <>
                <line x1={x(hover.day)} x2={x(hover.day)} y1={PAD.top} y2={y(0)} className="stroke-ring" />
                {hover.actual !== null && (
                  <circle cx={x(hover.day)} cy={y(hover.actual)} r={4} strokeWidth={2} className="fill-foreground stroke-card" />
                )}
              </>
            )}
          </svg>
        )}
        {hover && (
          <div
            className="pointer-events-none absolute top-0 z-10 w-40 rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg"
            style={{ left: Math.min(Math.max(x(hover.day) - 80, 0), Math.max(width - 160, 0)) }}
          >
            <p className="mb-1 text-muted-foreground">{formatDay(month, hover.day)}</p>
            <p className="flex justify-between gap-3">
              <span className="text-muted-foreground">Dépensé</span>
              <span className="num amount">{hover.actual === null ? '—' : formatEur(hover.actual)}</span>
            </p>
            <p className="flex justify-between gap-3">
              <span className="text-muted-foreground">Idéal</span>
              <span className="num amount">{formatEur(hover.ideal)}</span>
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

function formatDay(month: string, day: number): string {
  return new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00Z`).toLocaleDateString('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })
}
