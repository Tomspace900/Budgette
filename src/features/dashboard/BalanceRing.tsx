import { useState } from 'react'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'

const wholeEur = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
})

function fmtWhole(cents: number): string {
  return wholeEur.format(Math.round(cents / 100))
}

export interface BalanceSlice {
  key: string
  label: string
  /** Montant positif en centimes. */
  amount: number
  /** Part en pourcentage (0..100). */
  pct: number
  /** Moyenne 6 mois en pourcentage, ou null si historique insuffisant. */
  avgPct: number | null
  color: string
  transactions: Transaction[]
}

const R = 54
const CX = 70
const CY = 70
const CIRCUMFERENCE = 2 * Math.PI * R

/**
 * Anneau d'équilibre du mois (Fixes · Vie courante · Épargne / Exc.) avec comparaison à la moyenne 6 mois.
 * En mois négatif, l'anneau bascule en répartition des dépenses avec un centre ambre calme (jamais tout rouge).
 */
export function BalanceRing({
  slices,
  centerValue,
  centerLabel,
  centerColor,
  onSelect,
}: {
  slices: BalanceSlice[]
  centerValue: string
  centerLabel: string
  centerColor: string
  onSelect: (title: string, transactions: Transaction[]) => void
}) {
  const [hovered, setHovered] = useState<string | null>(null)
  const visible = slices.filter((s) => s.amount > 0)
  const total = visible.reduce((sum, s) => sum + s.amount, 0)
  const active = hovered ? visible.find((s) => s.key === hovered) ?? null : null

  const arcs = visible.reduce<{ items: { slice: BalanceSlice; dash: string; dashOffset: number }[]; offset: number }>(
    (acc, s) => {
      const share = total > 0 ? s.amount / total : 0
      const len = share * CIRCUMFERENCE
      const gap = visible.length > 1 ? 5 : 0
      const dash = `${Math.max(0, len - gap)} ${CIRCUMFERENCE}`
      acc.items.push({ slice: s, dash, dashOffset: -acc.offset })
      acc.offset += len
      return acc
    },
    { items: [], offset: 0 },
  ).items

  return (
    <div
      className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:gap-5"
      onPointerLeave={() => setHovered(null)}
    >
      <div className="shrink-0">
        <svg viewBox="0 0 140 140" className="size-32 select-none sm:size-36" role="img" aria-label="Équilibre du mois">
          <circle cx={CX} cy={CY} r={R} fill="none" stroke="var(--secondary)" strokeWidth={12} />
          {arcs.map(({ slice, dash, dashOffset }) => {
            const isDimmed = hovered !== null && hovered !== slice.key
            const clickable = slice.transactions.length > 0
            return (
              <circle
                key={slice.key}
                cx={CX}
                cy={CY}
                r={R}
                fill="none"
                stroke={slice.color}
                strokeWidth={12}
                strokeLinecap="round"
                strokeDasharray={dash}
                strokeDashoffset={dashOffset}
                transform={`rotate(-90 ${CX} ${CY})`}
                className={cn('transition-opacity duration-150', clickable && 'cursor-pointer')}
                style={{ opacity: isDimmed ? 0.25 : 0.92 }}
                onPointerEnter={(e) => {
                  if (e.pointerType === 'mouse') setHovered(slice.key)
                }}
                onClick={() => {
                  if (clickable) onSelect(slice.label, slice.transactions)
                }}
              />
            )
          })}
          <text
            x={CX}
            y={CY - 2}
            textAnchor="middle"
            className="num font-semibold"
            style={{
              fill: active ? active.color : centerColor,
              fontSize: active ? 15 : 20,
            }}
          >
            {active ? fmtWhole(active.amount) : centerValue}
          </text>
          <text x={CX} y={CY + 14} textAnchor="middle" fill="var(--muted-foreground)" style={{ fontSize: 10 }}>
            {active ? active.label : centerLabel}
          </text>
        </svg>
      </div>

      <ul className="w-full min-w-0 flex-1 space-y-1.5">
        {slices.map((slice) => {
          const isDimmed = hovered !== null && hovered !== slice.key
          const clickable = slice.transactions.length > 0
          const rowClass = cn(
            'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-[background-color,opacity] duration-150',
            clickable && 'hover:bg-accent/60',
            hovered === slice.key && 'bg-accent/60',
            isDimmed && 'opacity-35',
          )
          const content = (
            <>
              <span className="flex min-w-0 items-center gap-2">
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: slice.color }} aria-hidden />
                <span className="truncate font-medium text-foreground">{slice.label}</span>
              </span>
              <span className="flex shrink-0 items-baseline gap-2">
                <span className="num font-semibold text-foreground">{slice.pct} %</span>
                {slice.avgPct !== null && (
                  <span className="num text-[11px] text-muted-foreground">moy. {slice.avgPct} %</span>
                )}
              </span>
            </>
          )
          return (
            <li key={slice.key}>
              {clickable ? (
                <button
                  type="button"
                  className={rowClass}
                  onPointerEnter={(e) => {
                    if (e.pointerType === 'mouse') setHovered(slice.key)
                  }}
                  onClick={() => onSelect(slice.label, slice.transactions)}
                >
                  {content}
                </button>
              ) : (
                <div
                  className={rowClass}
                  onPointerEnter={(e) => {
                    if (e.pointerType === 'mouse') setHovered(slice.key)
                  }}
                >
                  {content}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
