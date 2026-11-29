import { useState } from 'react'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'

const wholeEur = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
})

function fmtWhole(cents: number, sign = false): string {
  const rounded = Math.round(cents / 100)
  const text = wholeEur.format(rounded)
  return sign && rounded > 0 ? `+${text}` : text
}

export interface SavingsAllocation {
  net: number
  invested: number
  investedTxs: Transaction[]
  livrets: number
  livretsTxs: Transaction[]
}

interface Segment {
  key: string
  label: string
  /** Montant affiché en centimes (peut être négatif pour un prélèvement trésorerie). */
  displayAmount: number
  /** Poids positif dans la barre. */
  weight: number
  /** Pourcentage affiché à droite, ou libellé court. */
  tag: string
  color: string
  dashed?: boolean
  transactions: Transaction[]
}

/**
 * Barre de destination de l'épargne réelle (3 états) :
 * 1) Mois positif normal : Investi · Livrets · Cash
 * 2) Mois positif où Investi + Livrets > Épargne : Investi · Livrets · Tréso (pointillé)
 * 3) Mois négatif : vue Financement (Déficit + éventuel Investi/Livrets), sans barre inversée.
 */
export function SavingsDestination({
  allocation,
  onSelect,
}: {
  allocation: SavingsAllocation
  onSelect: (title: string, transactions: Transaction[]) => void
}) {
  const [hovered, setHovered] = useState<string | null>(null)
  const { net, invested, investedTxs, livrets, livretsTxs } = allocation

  const segments = buildSegments(net, invested, investedTxs, livrets, livretsTxs)
  if (segments.length === 0) return null

  const W = 320
  const GAP = 4
  const totalWeight = segments.reduce((s, seg) => s + seg.weight, 0) || 1
  const usableW = W - GAP * Math.max(0, segments.length - 1)
  const bars = segments.reduce<{ items: { seg: Segment; x: number; w: number }[]; x: number }>(
    (acc, seg) => {
      const w = Math.max(12, (seg.weight / totalWeight) * usableW)
      acc.items.push({ seg, x: acc.x, w })
      acc.x += w + GAP
      return acc
    },
    { items: [], x: 0 },
  ).items

  return (
    <div className="space-y-2 border-t pt-2.5" onPointerLeave={() => setHovered(null)}>
      <svg viewBox={`0 0 ${W} 14`} className="block h-3.5 w-full select-none" role="img" aria-label="Destination de l'épargne">
        {bars.map(({ seg, x: bx, w }) => {
          const isDimmed = hovered !== null && hovered !== seg.key
          const clickable = seg.transactions.length > 0
          return (
            <rect
              key={seg.key}
              x={bx}
              y={1}
              width={w}
              height={12}
              rx={4}
              fill={seg.color}
              fillOpacity={seg.dashed ? 0.18 : 0.85}
              stroke={seg.dashed ? seg.color : undefined}
              strokeDasharray={seg.dashed ? '3 2' : undefined}
              strokeWidth={seg.dashed ? 1.2 : undefined}
              className={cn('transition-opacity duration-150', clickable && 'cursor-pointer')}
              style={{ opacity: isDimmed ? 0.25 : 1 }}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') setHovered(seg.key)
              }}
              onClick={() => {
                if (clickable) onSelect(seg.label, seg.transactions)
              }}
            />
          )
        })}
      </svg>

      <div
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${Math.min(segments.length, 3)}, minmax(0, 1fr))` }}
      >
        {segments.map((seg) => {
          const isDimmed = hovered !== null && hovered !== seg.key
          const clickable = seg.transactions.length > 0
          const cls = cn(
            'flex flex-col rounded-lg bg-secondary/50 px-2 py-1.5 text-left transition-[background-color,opacity] duration-150',
            clickable && 'cursor-pointer hover:bg-accent/70',
            hovered === seg.key && 'bg-accent/70',
            isDimmed && 'opacity-35',
          )
          const inner = (
            <>
              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: seg.color }} aria-hidden />
                <span className="truncate">{seg.label}</span>
              </span>
              <span className="mt-0.5 flex items-baseline justify-between gap-1">
                <span className="num text-xs font-semibold text-foreground">
                  {fmtWhole(seg.displayAmount, seg.displayAmount < 0)}
                </span>
                {seg.tag && <span className="num text-[10px] text-muted-foreground">{seg.tag}</span>}
              </span>
            </>
          )
          return clickable ? (
            <button
              key={seg.key}
              type="button"
              className={cls}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') setHovered(seg.key)
              }}
              onClick={() => onSelect(seg.label, seg.transactions)}
            >
              {inner}
            </button>
          ) : (
            <div
              key={seg.key}
              className={cls}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') setHovered(seg.key)
              }}
            >
              {inner}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function buildSegments(
  net: number,
  invested: number,
  investedTxs: Transaction[],
  livrets: number,
  livretsTxs: Transaction[],
): Segment[] {
  const segs: Segment[] = []

  // Cas 3 : mois négatif → vue Financement (sans barre inversée)
  if (net < 0) {
    const deficit = -net
    segs.push({
      key: 'deficit',
      label: 'Déficit',
      displayAmount: net,
      weight: deficit,
      tag: '',
      color: 'var(--warn)',
      transactions: [],
    })
    if (invested > 0) {
      segs.push({
        key: 'invested',
        label: 'Investi',
        displayAmount: invested,
        weight: invested,
        tag: '',
        color: 'var(--cat-violet)',
        transactions: investedTxs,
      })
    }
    if (livrets !== 0) {
      segs.push({
        key: 'livrets',
        label: 'Livrets',
        displayAmount: livrets,
        weight: Math.abs(livrets),
        tag: livrets < 0 ? 'puisé' : '',
        color: 'var(--cat-aqua)',
        dashed: livrets < 0,
        transactions: livretsTxs,
      })
    }
    return segs
  }

  if (net === 0 && invested === 0 && livrets === 0) return []

  const posInvested = Math.max(0, invested)
  const posLivrets = Math.max(0, livrets)
  const placed = posInvested + posLivrets
  const base = Math.max(net, placed, 1)

  if (posInvested > 0) {
    segs.push({
      key: 'invested',
      label: 'Investi',
      displayAmount: posInvested,
      weight: posInvested,
      tag: `${Math.round((posInvested / base) * 100)} %`,
      color: 'var(--cat-violet)',
      transactions: investedTxs,
    })
  }
  if (posLivrets > 0) {
    segs.push({
      key: 'livrets',
      label: 'Livrets',
      displayAmount: posLivrets,
      weight: posLivrets,
      tag: `${Math.round((posLivrets / base) * 100)} %`,
      color: 'var(--cat-aqua)',
      transactions: livretsTxs,
    })
  }

  const cash = net - placed
  if (cash > 0) {
    segs.push({
      key: 'cash',
      label: 'Cash',
      displayAmount: cash,
      weight: cash,
      tag: `${Math.round((cash / base) * 100)} %`,
      color: 'var(--gain)',
      transactions: [],
    })
  } else if (cash < 0) {
    segs.push({
      key: 'treasury',
      label: 'Tréso',
      displayAmount: cash,
      weight: -cash,
      tag: 'puisé',
      color: 'var(--warn)',
      dashed: true,
      transactions: [],
    })
  }

  return segs
}
