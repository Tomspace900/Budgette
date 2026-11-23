import { useId, useLayoutEffect, useRef, useState } from 'react'
import { formatEur } from '@/domain/money'
import type { Pace } from '@/domain/pace'

const HEIGHT = 160
const PAD = { top: 16, right: 12, bottom: 22, left: 48 }

const wholeEur = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
})

function formatWholeEur(cents: number): string {
  return wholeEur.format(Math.round(cents / 100))
}

/** Dépense cumulée du budget quotidien face au rythme idéal, avec aire différentielle bicolore. */
export function PaceChart({ pace, month }: { pace: Pace; month: string }) {
  const uid = useId()
  const underClipId = `${uid}-under`
  const overClipId = `${uid}-over`
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hoverDay, setHoverDay] = useState<number | null>(null)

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

  const { daysInMonth, cumulative, target, refDay, projected } = pace
  const top = Math.max(target, pace.spent, projected ?? 0, 100) * 1.12
  const innerW = Math.max(width - PAD.left - PAD.right, 0)
  const innerH = HEIGHT - PAD.top - PAD.bottom
  const x = (day: number) => PAD.left + (day / daysInMonth) * innerW
  const y = (cents: number) => PAD.top + innerH - (Math.max(cents, 0) / top) * innerH

  const points: [number, number][] = [[0, 0], ...cumulative.map((c, i): [number, number] => [i + 1, c])]
  const curvePath = points.map(([d, c], i) => `${i === 0 ? 'M' : 'L'}${x(d)},${y(c)}`).join(' ')
  const idealAtRef = Math.round((target * refDay) / daysInMonth)
  const areaPoints = [
    ...points.map(([d, c]) => `${x(d)},${y(c)}`),
    `${x(refDay)},${y(idealAtRef)}`,
  ].join(' ')

  const x0 = x(0)
  const y0 = y(0)
  const xEnd = x(daysInMonth)
  const yTarget = y(target)
  const clipUnderPoints = `${x0 - 4},${y0} ${x0},${y0} ${xEnd},${yTarget} ${xEnd + 4},${yTarget} ${xEnd + 4},${HEIGHT} ${x0 - 4},${HEIGHT}`
  const clipOverPoints = `${x0 - 4},${y0} ${x0 - 4},0 ${xEnd + 4},0 ${xEnd + 4},${yTarget} ${xEnd},${yTarget} ${x0},${y0}`

  const overAtRef = pace.spent > idealAtRef
  const refColor = overAtRef ? 'var(--loss)' : 'var(--gain)'
  const showProjection = projected !== null && refDay < daysInMonth && refDay > 0
  const projOver = (projected ?? 0) > target
  const projColor = projOver ? 'var(--loss)' : 'var(--gain)'
  const projLabel = projected !== null ? `~${formatWholeEur(projected)}` : ''
  const projPillW = Math.max(52, projLabel.length * 6.5 + 14)
  const projY = projected !== null ? y(projected) : y0
  const projPillY = Math.min(Math.max(projY - 9, 4), y0 - 20)
  const projPillX = Math.max(PAD.left + 4, xEnd - projPillW - 8)

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (innerW <= 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const day = Math.round(((e.clientX - rect.left - PAD.left) / innerW) * daysInMonth)
    setHoverDay(Math.min(Math.max(day, 1), daysInMonth))
  }

  const hover =
    hoverDay === null
      ? null
      : {
          day: hoverDay,
          actual: hoverDay <= refDay ? cumulative[hoverDay - 1] : null,
          ideal: Math.round((target * hoverDay) / daysInMonth),
        }

  const showRefTick = pace.status === 'current' && refDay > 2 && refDay < daysInMonth - 2

  return (
    <div ref={wrapper} className="relative">
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Dépense cumulée du budget quotidien : ${formatEur(pace.spent)} sur ${formatEur(target)}`}
          className="block touch-none"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHoverDay(null)}
        >
          <defs>
            <clipPath id={underClipId}>
              <polygon points={clipUnderPoints} />
            </clipPath>
            <clipPath id={overClipId}>
              <polygon points={clipOverPoints} />
            </clipPath>
          </defs>

          {/* Repères horizontaux et graduations Y */}
          {target > 0 && (
            <>
              <line
                x1={PAD.left}
                x2={width - PAD.right}
                y1={yTarget}
                y2={yTarget}
                stroke="var(--border)"
                strokeDasharray="3 3"
              />
              <line
                x1={PAD.left}
                x2={width - PAD.right}
                y1={y(target / 2)}
                y2={y(target / 2)}
                stroke="var(--border)"
                strokeOpacity={0.5}
              />
              <text x={PAD.left - 6} y={yTarget + 3} textAnchor="end" className="num fill-muted-foreground text-[10px]">
                {formatWholeEur(target)}
              </text>
              <text
                x={PAD.left - 6}
                y={y(target / 2) + 3}
                textAnchor="end"
                className="num fill-muted-foreground text-[10px]"
              >
                {formatWholeEur(target / 2)}
              </text>
            </>
          )}
          <line x1={PAD.left} x2={width - PAD.right} y1={y0} y2={y0} stroke="var(--border)" />
          <text x={PAD.left - 6} y={y0 + 3} textAnchor="end" className="num fill-muted-foreground text-[10px]">
            0 €
          </text>

          {/* Diagonale du rythme idéal */}
          {target > 0 && (
            <line
              x1={x0}
              y1={y0}
              x2={xEnd}
              y2={yTarget}
              stroke="var(--muted-foreground)"
              strokeOpacity={0.45}
              strokeDasharray="4 4"
              strokeWidth={1.2}
            />
          )}

          {/* Aire différentielle et courbe bicolore */}
          {refDay > 0 && (
            <>
              {target > 0 && (
                <>
                  <polygon
                    points={areaPoints}
                    fill="var(--loss)"
                    fillOpacity={0.22}
                    clipPath={`url(#${overClipId})`}
                  />
                  <polygon
                    points={areaPoints}
                    fill="var(--gain)"
                    fillOpacity={0.16}
                    clipPath={`url(#${underClipId})`}
                  />
                </>
              )}
              <path
                d={curvePath}
                fill="none"
                stroke="var(--loss)"
                strokeWidth={2.2}
                strokeLinejoin="round"
                strokeLinecap="round"
                clipPath={`url(#${overClipId})`}
              />
              <path
                d={curvePath}
                fill="none"
                stroke="var(--gain)"
                strokeWidth={2.2}
                strokeLinejoin="round"
                strokeLinecap="round"
                clipPath={`url(#${underClipId})`}
              />
            </>
          )}

          {/* Projection en fin de mois */}
          {showProjection && (
            <>
              <line
                x1={x(refDay)}
                y1={y(pace.spent)}
                x2={xEnd}
                y2={projY}
                stroke={projColor}
                strokeWidth={1.6}
                strokeDasharray="3 4"
              />
              <circle cx={xEnd} cy={projY} r={3} fill={projColor} />
              <rect
                x={projPillX}
                y={projPillY}
                width={projPillW}
                height={18}
                rx={9}
                fill={projColor}
                fillOpacity={0.16}
              />
              <text
                x={projPillX + projPillW / 2}
                y={projPillY + 12.5}
                textAnchor="middle"
                fontSize={10}
                fontWeight={600}
                fill={projColor}
                className="num"
              >
                {projLabel}
              </text>
            </>
          )}

          {/* Point du jour de référence */}
          {refDay > 0 && (
            <circle cx={x(refDay)} cy={y(pace.spent)} r={4} fill={refColor} stroke="var(--card)" strokeWidth={2} />
          )}

          {/* Graduations X */}
          <text x={x0} y={HEIGHT - 5} textAnchor="start" className="num fill-muted-foreground text-[10px]">
            1
          </text>
          {showRefTick ? (
            <text
              x={x(refDay)}
              y={HEIGHT - 5}
              textAnchor="middle"
              className="num fill-foreground text-[10px] font-semibold"
            >
              J{refDay}
            </text>
          ) : (
            <text
              x={x(Math.round(daysInMonth / 2))}
              y={HEIGHT - 5}
              textAnchor="middle"
              className="num fill-muted-foreground text-[10px]"
            >
              {Math.round(daysInMonth / 2)}
            </text>
          )}
          <text x={xEnd} y={HEIGHT - 5} textAnchor="end" className="num fill-muted-foreground text-[10px]">
            {daysInMonth}
          </text>

          {/* Curseur au survol */}
          {hover && (
            <>
              <line x1={x(hover.day)} x2={x(hover.day)} y1={PAD.top} y2={y0} stroke="var(--ring)" />
              {hover.actual !== null && (
                <circle
                  cx={x(hover.day)}
                  cy={y(hover.actual)}
                  r={4}
                  strokeWidth={2}
                  fill={hover.actual > hover.ideal ? 'var(--loss)' : 'var(--gain)'}
                  stroke="var(--card)"
                />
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
            <span className="num">{hover.actual === null ? '—' : formatEur(hover.actual)}</span>
          </p>
          <p className="flex justify-between gap-3">
            <span className="text-muted-foreground">Idéal</span>
            <span className="num">{formatEur(hover.ideal)}</span>
          </p>
        </div>
      )}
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
