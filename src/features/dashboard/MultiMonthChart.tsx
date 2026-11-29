import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Amount } from '@/components/Amount'
import { formatMonth } from '@/domain/budgetMonth'
import { categoryColor, categoryStyle } from '@/domain/categoryStyle'
import { formatEur } from '@/domain/money'
import type { Category } from '@/domain/settings'
import { cn } from '@/lib/utils'
import type { MonthSummary } from '@/store/ledger'

type ChartMode = 'categories' | 'balance'

const HEIGHT = 164
const PAD = { top: 14, right: 8, bottom: 22, left: 8 }
const BAR_MAX = 26
const MAX_TOP_CATS = 5

interface StackKey {
  id: string
  label: string
  color: string
}

/**
 * Bloc Multi-mois (12 mois) à 2 vues :
 * - Catégories : colonnes empilées par catégorie + ligne pointillée des Revenus + filtre par catégorie.
 * - Bilan : barres divergentes d'épargne nette (+/−) autour de zéro.
 */
export function MultiMonthChart({
  summaries,
  categories,
  month,
  current,
  onSelect,
}: {
  summaries: MonthSummary[]
  categories: Category[]
  month: string
  current: string
  onSelect: (month: string) => void
}) {
  const [mode, setMode] = useState<ChartMode>('categories')
  const [isolated, setIsolated] = useState<string | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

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

  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])

  // Top catégories sur la fenêtre de 12 mois + Autres + Exceptionnel
  const { stackKeys, rows } = useMemo(() => {
    const totals = new Map<string, number>()
    let hasExc = false
    for (const s of summaries) {
      for (const [id, val] of Object.entries(s.categorySpent)) {
        if (val > 0) totals.set(id, (totals.get(id) ?? 0) + val)
      }
      if (s.exceptionalTotal < 0) hasExc = true
    }

    const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1])
    const topIds = sorted.slice(0, MAX_TOP_CATS).map(([id]) => id)
    const topSet = new Set(topIds)
    const hasOther = sorted.length > MAX_TOP_CATS

    const keys: StackKey[] = topIds.map((id) => {
      const cat = categoryById.get(id)
      const style = categoryStyle(cat)
      return {
        id,
        label: cat?.name ?? id,
        color: categoryColor(style.color),
      }
    })
    if (hasOther) {
      keys.push({ id: '__other__', label: 'Autres', color: 'var(--muted-foreground)' })
    }
    if (hasExc) {
      keys.push({ id: '__exc__', label: 'Exc.', color: 'var(--warn)' })
    }

    const mapped = summaries.map((s) => {
      const values: Record<string, number> = {}
      let other = 0
      for (const [id, val] of Object.entries(s.categorySpent)) {
        if (val <= 0) continue
        if (topSet.has(id)) values[id] = val
        else other += val
      }
      if (hasOther && other > 0) values.__other__ = other
      const exc = Math.max(0, 0 - s.exceptionalTotal)
      if (hasExc && exc > 0) values.__exc__ = exc

      const income = s.expectedIncome + s.otherIncomeTotal
      const totalSpent = Object.values(values).reduce((acc, v) => acc + v, 0)
      return {
        month: s.month,
        income,
        totalSpent,
        net: s.realSavingsNet,
        values,
      }
    })

    return { stackKeys: keys, rows: mapped }
  }, [summaries, categoryById])

  const activeKeys = isolated ? stackKeys.filter((k) => k.id === isolated) : stackKeys
  const total12Net = useMemo(() => rows.reduce((s, r) => s + r.net, 0), [rows])

  const selectedIdx = rows.findIndex((r) => r.month === month)
  const shownIdx = hover ?? (mode === 'categories' ? selectedIdx : -1)
  const tip = shownIdx >= 0 ? rows[shownIdx] : null

  const innerW = Math.max(width - PAD.left - PAD.right, 0)
  const innerH = HEIGHT - PAD.top - PAD.bottom
  const band = innerW / Math.max(rows.length, 1)
  const barW = Math.min(BAR_MAX, band * 0.58)
  const cx = (i: number) => PAD.left + band * (i + 0.5)
  const every = band < 34 ? 2 : 1

  // Échelles mode Catégories
  const maxCatY = useMemo(() => {
    if (isolated) {
      return Math.max(...rows.map((r) => r.values[isolated] ?? 0), 100) * 1.15
    }
    return Math.max(...rows.map((r) => Math.max(r.totalSpent, r.income)), 100) * 1.12
  }, [rows, isolated])
  const yCat = (v: number) => PAD.top + innerH - (Math.max(0, v) / maxCatY) * innerH

  // Échelles mode Bilan
  const { midY, maxPos, maxNeg } = useMemo(() => {
    const pos = Math.max(...rows.map((r) => Math.max(0, r.net)), 100)
    const neg = Math.max(...rows.map((r) => Math.max(0, -r.net)), 0)
    const ratioPos = neg === 0 ? 1 : Math.min(0.82, Math.max(0.28, pos / (pos + neg)))
    return {
      midY: PAD.top + innerH * ratioPos,
      maxPos: pos * 1.12,
      maxNeg: Math.max(neg * 1.15, 100),
    }
  }, [rows, innerH])

  const revPoints = rows
    .map((r, i) => (r.income > 0 ? `${cx(i)},${yCat(r.income)}` : null))
    .filter((p): p is string => p !== null)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h2 className="text-sm font-medium">Mois par mois</h2>
          <div role="group" aria-label="Vue multi-mois" className="inline-flex rounded-lg bg-secondary p-0.5 text-xs">
            {(['categories', 'balance'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => {
                  setMode(m)
                  setHover(null)
                }}
                className={cn(
                  'rounded-md px-2.5 py-1 transition-colors',
                  mode === m
                    ? 'bg-card font-medium text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {m === 'categories' ? 'Catégories' : 'Bilan'}
              </button>
            ))}
          </div>
        </div>

        {/* Résumé dynamique dans l'en-tête */}
        {mode === 'categories' && tip && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">
              {formatMonth(tip.month)}
              {tip.month === current && ' · en cours'} ·{' '}
              {isolated ? (
                <Amount cents={tip.values[isolated] ?? 0} className="font-semibold text-foreground" />
              ) : (
                <>
                  <Amount cents={tip.totalSpent} className="font-semibold text-foreground" />
                  {tip.income > 0 && (
                    <>
                      {' '}
                      / <Amount cents={tip.income} />
                    </>
                  )}
                </>
              )}
            </span>
            {!isolated && tip.income > 0 && (
              <span
                className={cn(
                  'num rounded-full px-2 py-0.5 font-medium',
                  tip.net >= 0 ? 'bg-gain/15 text-gain' : 'bg-warn/15 text-warn',
                )}
              >
                {formatEur(tip.net, { sign: true })}
              </span>
            )}
          </div>
        )}

        {mode === 'balance' && (
          <div className="flex items-center gap-2 text-xs">
            {tip ? (
              <>
                <span className="text-muted-foreground">{formatMonth(tip.month)}</span>
                <span
                  className={cn(
                    'num rounded-full px-2 py-0.5 font-medium',
                    tip.net >= 0 ? 'bg-gain/15 text-gain' : 'bg-warn/15 text-warn',
                  )}
                >
                  {formatEur(tip.net, { sign: true })}
                </span>
              </>
            ) : (
              <>
                <span className="text-muted-foreground">{rows.length} mois</span>
                <span
                  className={cn(
                    'num rounded-full px-2 py-0.5 font-medium',
                    total12Net >= 0 ? 'bg-gain/15 text-gain' : 'bg-warn/15 text-warn',
                  )}
                >
                  {formatEur(total12Net, { sign: true })}
                </span>
              </>
            )}
          </div>
        )}
      </div>

      {/* Filtres catégories (mode Catégories uniquement) */}
      {mode === 'categories' && stackKeys.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setIsolated(null)}
            className={cn(
              'rounded-full border px-2.5 py-0.5 text-[11px] transition-colors',
              isolated === null
                ? 'border-foreground/30 bg-accent font-medium text-foreground'
                : 'border-border text-muted-foreground hover:text-foreground',
            )}
          >
            Tout
          </button>
          {stackKeys.map((k) => {
            const active = isolated === k.id
            return (
              <button
                key={k.id}
                type="button"
                onClick={() => setIsolated((cur) => (cur === k.id ? null : k.id))}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors',
                  active
                    ? 'border-foreground/30 bg-accent font-medium text-foreground'
                    : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                <span className="size-1.5 rounded-full" style={{ backgroundColor: k.color }} aria-hidden />
                {k.label}
              </button>
            )
          })}
        </div>
      )}

      <div ref={wrapper} className="relative">
        {width > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={mode === 'categories' ? 'Dépenses par catégorie sur 12 mois' : 'Bilan mensuel sur 12 mois'}
            className="block select-none touch-pan-y"
            onPointerLeave={() => setHover(null)}
          >
            {mode === 'categories' ? (
              <>
                <line
                  x1={PAD.left}
                  y1={yCat(0)}
                  x2={width - PAD.right}
                  y2={yCat(0)}
                  stroke="var(--border)"
                />
                {rows.map((r, i) => {
                  const xCenter = cx(i)
                  const bx = xCenter - barW / 2
                  let acc = 0
                  const isSelected = r.month === month
                  const isDimmed = hover !== null && hover !== i
                  const over = !isolated && r.income > 0 && r.totalSpent > r.income
                  return (
                    <g
                      key={r.month}
                      className="cursor-pointer transition-opacity duration-150"
                      style={{ opacity: isDimmed ? 0.35 : 1 }}
                      onPointerEnter={(e) => {
                        if (e.pointerType === 'mouse') setHover(i)
                      }}
                      onClick={() => onSelect(r.month)}
                    >
                      {activeKeys.map((k) => {
                        const val = r.values[k.id] ?? 0
                        if (val <= 0) return null
                        const yTop = yCat(acc + val)
                        const yBot = yCat(acc)
                        acc += val
                        return (
                          <rect
                            key={k.id}
                            x={bx}
                            y={yTop}
                            width={barW}
                            height={Math.max(1.5, yBot - yTop - 1)}
                            rx={2.5}
                            fill={k.color}
                            fillOpacity={isSelected ? 0.95 : 0.78}
                          />
                        )
                      })}
                      {over && <circle cx={xCenter} cy={yCat(acc) - 6} r={2.5} fill="var(--warn)" />}
                      {(i % every === 0 || isSelected) && (
                        <text
                          x={xCenter}
                          y={HEIGHT - 5}
                          textAnchor="middle"
                          style={{
                            fontSize: 10,
                            fill: isSelected ? 'var(--foreground)' : over ? 'var(--warn)' : 'var(--muted-foreground)',
                            fontWeight: isSelected ? 600 : 400,
                          }}
                        >
                          {shortMonthLabel(r.month)}
                        </text>
                      )}
                      <rect x={PAD.left + i * band} y={PAD.top} width={band} height={innerH} fill="transparent" />
                    </g>
                  )
                })}

                {!isolated && revPoints.length >= 2 && (
                  <polyline
                    points={revPoints.join(' ')}
                    fill="none"
                    stroke="var(--foreground)"
                    strokeOpacity={0.65}
                    strokeWidth={1.6}
                    strokeDasharray="4 4"
                    pointerEvents="none"
                  />
                )}
              </>
            ) : (
              <>
                <line
                  x1={PAD.left}
                  y1={midY}
                  x2={width - PAD.right}
                  y2={midY}
                  stroke="var(--border)"
                  strokeWidth={1.2}
                />
                {rows.map((r, i) => {
                  const xCenter = cx(i)
                  const bx = xCenter - barW / 2
                  const isPos = r.net >= 0
                  const maxUp = midY - PAD.top
                  const maxDown = PAD.top + innerH - midY
                  const h = isPos
                    ? Math.max(2, (r.net / maxPos) * maxUp)
                    : Math.max(2, (Math.abs(r.net) / maxNeg) * maxDown)
                  const y = isPos ? midY - h : midY + 1
                  const isSelected = r.month === month
                  const isDimmed = hover !== null && hover !== i
                  return (
                    <g
                      key={r.month}
                      className="cursor-pointer transition-opacity duration-150"
                      style={{ opacity: isDimmed ? 0.35 : 1 }}
                      onPointerEnter={(e) => {
                        if (e.pointerType === 'mouse') setHover(i)
                      }}
                      onClick={() => onSelect(r.month)}
                    >
                      <rect
                        x={bx}
                        y={y}
                        width={barW}
                        height={h}
                        rx={3.5}
                        fill={isPos ? 'var(--gain)' : 'var(--warn)'}
                        fillOpacity={isSelected ? 0.95 : 0.72}
                      />
                      {(i % every === 0 || isSelected) && (
                        <text
                          x={xCenter}
                          y={HEIGHT - 5}
                          textAnchor="middle"
                          style={{
                            fontSize: 10,
                            fill: isSelected ? 'var(--foreground)' : !isPos ? 'var(--warn)' : 'var(--muted-foreground)',
                            fontWeight: isSelected ? 600 : 400,
                          }}
                        >
                          {shortMonthLabel(r.month)}
                        </text>
                      )}
                      <rect x={PAD.left + i * band} y={PAD.top} width={band} height={innerH} fill="transparent" />
                    </g>
                  )
                })}
              </>
            )}
          </svg>
        )}
      </div>
    </div>
  )
}

const SHORT_MONTHS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sept', 'Oct', 'Nov', 'Déc'] as const

function shortMonthLabel(month: string): string {
  const m = Number(month.slice(5, 7))
  return SHORT_MONTHS[m - 1] ?? month.slice(5)
}
