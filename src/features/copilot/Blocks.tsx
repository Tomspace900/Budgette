import { ChevronDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { TransactionRow } from '@/components/TransactionRow'
import { useTransactionsByRefs } from '@/data/ledger'
import { parseChanges } from '@/domain/ai/changes'
import { type ChartSpec, indexByRef, parseChart, parseRefs } from '@/domain/ai/refs'
import { Changes } from './Changes'
import { formatEur } from '@/domain/money'
import { cn } from '@/lib/utils'
import { AiLoader } from './AiLoader'
import type { FenceRenderer } from './Markdown'

/** Blocs spéciaux du copilote : opérations citées, modifications proposées et graphiques. */
export const renderBlock: FenceRenderer = (lang, body, closed, info) => {
  if (lang !== 'operations' && lang !== 'chart' && lang !== 'modifications') return null
  if (!closed) return <Placeholder />
  if (lang === 'operations') return <Operations refs={parseRefs(body)} title={info} />
  if (lang === 'modifications') {
    const changes = parseChanges(body, info)
    return changes ? <Changes changes={changes} /> : <p className="text-xs text-muted-foreground">Modifications illisibles.</p>
  }
  const spec = parseChart(body)
  return spec ? <Chart spec={spec} /> : <p className="text-xs text-muted-foreground">Graphique illisible.</p>
}

function Placeholder() {
  return (
    <div className="grid h-24 place-items-center rounded-xl border border-ai/20 bg-ai/5">
      <AiLoader />
    </div>
  )
}

/** Lignes montrées avant « Voir les autres ». */
const FOLDED = 5

/** Opérations retenues par le copilote : en-tête calculé par l'appli, liste repliée au-delà de cinq. */
function Operations({ refs, title }: { refs: string[]; title: string }) {
  const { transactions } = useTransactionsByRefs(refs)
  const byRef = useMemo(() => indexByRef(transactions), [transactions])
  const [expanded, setExpanded] = useState(false)
  const found = refs.flatMap((ref) => byRef.get(ref) ?? [])
  if (found.length === 0) return <p className="text-xs text-muted-foreground">Opérations introuvables.</p>
  const total = found.reduce((s, t) => s + t.amount, 0)
  const shown = expanded ? found : found.slice(0, FOLDED)
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-baseline justify-between gap-3 border-b px-4 py-2.5 text-xs">
        <span className="min-w-0 truncate font-medium text-foreground">{title || 'Opérations'}</span>
        <span className="shrink-0 text-muted-foreground">
          {found.length} opération{found.length > 1 ? 's' : ''} ·{' '}
          <span className="num amount text-foreground">{formatEur(total)}</span>
        </span>
      </div>
      <ul className="divide-y">
        {shown.map((t) => (
          <TransactionRow key={t.id} t={t} showDate />
        ))}
      </ul>
      {found.length > FOLDED && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="flex w-full items-center justify-center gap-1 border-t py-2.5 text-xs text-ai transition-colors hover:bg-ai/5"
        >
          {expanded ? 'Replier' : `Voir les ${found.length - FOLDED} autres`}
          <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} aria-hidden />
        </button>
      )}
    </div>
  )
}

/** Teintes des parts d'un camembert, dans l'ordre fixe de la palette des catégories. */
const SLICE_COLORS = ['blue', 'orange', 'aqua', 'yellow', 'magenta', 'violet'].map((c) => `var(--cat-${c})`)
const OTHER_COLOR = 'var(--cat-gray)'

function Chart({ spec }: { spec: ChartSpec }) {
  return (
    <figure className="rounded-xl border bg-card p-3.5">
      {spec.title && <figcaption className="mb-3 text-xs font-medium text-muted-foreground">{spec.title}</figcaption>}
      {spec.type === 'bar' ? <Bars data={spec.data} /> : <Donut data={spec.data} />}
    </figure>
  )
}

const euros = (value: number) => formatEur(Math.round(value * 100))

/** Barres horizontales : une seule série, valeur écrite au bout de chaque barre. */
function Bars({ data }: { data: ChartSpec['data'] }) {
  const max = Math.max(...data.map((d) => Math.abs(d.value)), 0) || 1
  return (
    <ul className="max-w-lg space-y-1.5">
      {data.map((d, i) => (
        <li key={i} className="grid grid-cols-[minmax(0,7rem)_1fr] items-center gap-3 text-xs" title={`${d.label} : ${euros(d.value)}`}>
          <span className="truncate text-muted-foreground">{d.label}</span>
          <span className="flex min-w-0 items-center gap-2">
            <span
              className="h-4 min-w-1 rounded-r-[4px] bg-ai/80"
              style={{ width: `${(Math.abs(d.value) / max) * 75}%` }}
            />
            <span className="num amount shrink-0 text-foreground">{euros(d.value)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Anneau à six parts au plus, les suivantes regroupées en « Autres » ; la légende porte les valeurs. */
function Donut({ data }: { data: ChartSpec['data'] }) {
  const sorted = data.filter((d) => d.value > 0).sort((a, b) => b.value - a.value)
  const head = sorted.length > SLICE_COLORS.length ? sorted.slice(0, SLICE_COLORS.length - 1) : sorted
  const rest = sorted.slice(head.length)
  const parts = [
    ...head.map((d, i) => ({ ...d, color: SLICE_COLORS[i] })),
    ...(rest.length ? [{ label: 'Autres', value: rest.reduce((s, d) => s + d.value, 0), color: OTHER_COLOR }] : []),
  ]
  const total = parts.reduce((s, d) => s + d.value, 0)
  if (total === 0) return null

  const size = 112
  const stroke = 18
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  // Écart de 2 px entre les parts, laissé par la couleur du fond.
  const gap = parts.length > 1 ? 2 : 0
  let offset = 0

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <svg viewBox={`0 0 ${size} ${size}`} className="size-28 shrink-0 -rotate-90" role="img" aria-label="Répartition">
        {parts.map((p, i) => {
          const length = (p.value / total) * circumference
          const dash = Math.max(length - gap, 0.5)
          const circle = (
            <circle
              key={i}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={p.color}
              strokeWidth={stroke}
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={-offset}
            >
              <title>{`${p.label} : ${euros(p.value)}`}</title>
            </circle>
          )
          offset += length
          return circle
        })}
      </svg>
      <ul className="w-full min-w-0 flex-1 space-y-1 text-xs">
        {parts.map((p, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.color }} aria-hidden />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.label}</span>
            <span className="num amount shrink-0 text-foreground">{euros(p.value)}</span>
            <span className="num w-8 shrink-0 text-right text-muted-foreground">{Math.round((p.value / total) * 100)} %</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
