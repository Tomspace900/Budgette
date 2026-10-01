import { ArrowDown, ArrowUp, Check, ChevronRight, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { computeMonth, type LineResult } from '@/domain/budget'
import { formatMonth } from '@/domain/budgetMonth'
import { formatEur } from '@/domain/money'
import { computePace, todayIso } from '@/domain/pace'
import { categoryAverages, monthlySpending } from '@/domain/trends'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { type Drill, DrillSheet } from './DrillSheet'
import { PaceChart } from './PaceChart'
import { TrendChart } from './TrendChart'

/** Nombre de mois montrés par la tendance. */
const TREND_MONTHS = 12

export function OverviewView({
  month,
  months,
  onSelectMonth,
}: {
  month: string
  /** Mois couverts par les relevés, du plus ancien au plus récent. */
  months: string[]
  onSelectMonth: (month: string) => void
}) {
  const transactions = useLedger((s) => s.transactions)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const livretBalance = useLedger((s) => s.closingBalances.livretA)
  const settings = useSettings()
  const [drill, setDrill] = useState<Drill | null>(null)
  const [drillOpen, setDrillOpen] = useState(false)
  const openDrill = (title: string, list: Transaction[]) => {
    setDrill({ title, transactions: list })
    setDrillOpen(true)
  }

  const b = useMemo(
    () => computeMonth(transactions, month, settings, new Set(exceptionalIds)),
    [transactions, month, settings, exceptionalIds],
  )
  const pace = useMemo(
    () => computePace(b.envelope.transactions, b.envelope.target, month, todayIso()),
    [b, month],
  )
  const exceptionalSet = useMemo(() => new Set(exceptionalIds), [exceptionalIds])
  const trend = useMemo(
    () => monthlySpending(transactions, months.slice(-TREND_MONTHS), settings, exceptionalSet),
    [transactions, months, settings, exceptionalSet],
  )
  const averages = useMemo(
    () => categoryAverages(transactions, month, months, settings, exceptionalSet),
    [transactions, month, months, settings, exceptionalSet],
  )
  const dca = b.lines.find((l) => l.id === 'dca')!
  const tranchesLeft = b.tranches.filter((t) => !t.done).length
  const livretExpected = settings.livretFloor + tranchesLeft * settings.tranches.amount
  const startLabel = formatMonth(settings.startMonth).toLowerCase()
  const live = pace.status === 'current'
  const topCategory = Math.max(...b.categories.map((c) => Math.max(c.actual, averages.get(c.id) ?? 0)), 1)
  const biggest = [...b.cushion.unplanned].filter((t) => t.amount < 0).sort((x, y) => x.amount - y.amount).slice(0, 4)

  return (
    <div className="space-y-4">
      {b.isTransition && (
        <p className="rounded-xl border bg-card px-4 py-3 text-xs text-muted-foreground">
          Mois de rodage : le fonctionnement à trois comptes démarre en {startLabel}. Les écarts
          sont indicatifs.
        </p>
      )}

      <Card>
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <div>
            <h2 className="text-sm font-medium">
              {live ? "Dépensable aujourd'hui" : "Reste pour courses et sorties"}
            </h2>
            <Amount
              cents={live ? pace.perDay! : pace.left}
              className={cn('mt-1 block text-4xl font-medium sm:text-5xl', pace.left < 0 && 'text-loss')}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {live
                ? `Courses et sorties · ${pace.daysLeft} jour${pace.daysLeft > 1 ? 's' : ''} restant${pace.daysLeft > 1 ? 's' : ''}, aujourd'hui compris`
                : 'Courses et sorties · mois clos'}
            </p>
          </div>
          <dl className="grid grid-cols-3 gap-x-6 text-right">
            <Figure label="Dépensé">
              <Amount cents={pace.spent} />
            </Figure>
            <Figure label={live ? 'Reste par semaine' : 'Budget'}>
              <Amount cents={live ? pace.perWeek! : pace.target} />
            </Figure>
            <Figure label={live ? 'Atterrissage' : 'Consommé'}>
              {live ? (
                <Amount cents={pace.projected!} className={pace.projected! > pace.target ? 'text-loss' : ''} />
              ) : (
                <span className="num">{Math.round((pace.spent / pace.target) * 100)} %</span>
              )}
            </Figure>
          </dl>
        </div>
        <PaceChart pace={pace} month={month} />
        <div className="grid gap-2 sm:grid-cols-2">
          {b.envelope.parts.map((part) => (
            <SplitButton
              key={part.id}
              label={part.name}
              value={part.actual}
              target={part.target}
              onClick={() => openDrill(part.name, part.transactions)}
            />
          ))}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle title="Marge BoursoBank" caption={`Ce qui reste du mois, prévu ${formatEur(b.cushion.target)}`} />
          <Amount
            cents={b.cushion.left}
            className={cn('block text-3xl font-medium', b.cushion.left < 0 && 'text-loss')}
          />
          <Bar value={b.cushion.target - b.cushion.left} max={b.cushion.target} />
          {b.cushion.left < 0 && (
            <p className="flex items-start gap-2 text-xs text-loss">
              <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
              Marge dépassée de {formatEur(-b.cushion.left)} : le compte courant est à découvert
              sur le mois.
            </p>
          )}
          {biggest.length > 0 && (
            <ul className="space-y-1.5 border-t pt-2.5">
              {biggest.map((t) => (
                <li key={t.id} className="flex items-baseline justify-between gap-3 text-xs">
                  <span className="truncate text-muted-foreground">{t.label}</span>
                  <Amount cents={t.amount} />
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => openDrill('Imprévus BoursoBank', b.cushion.unplanned)}
            className="flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors hover:bg-accent active:scale-[0.99]"
          >
            <span>
              <span className="num">{b.cushion.unplanned.length}</span> imprévus ·{' '}
              <Amount cents={b.cushion.unplannedNet} /> nets
            </span>
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
          </button>
          <Stat label="Exceptionnel, hors budget">
            <Amount cents={b.exceptional.total} tone="muted" />
          </Stat>
          <Stat label="Marge cumulée">
            {b.cushion.cumulative === null ? (
              <span className="text-xs text-muted-foreground">dès {startLabel}</span>
            ) : (
              <Amount cents={b.cushion.cumulative} className={b.cushion.cumulative < 0 ? 'text-loss' : ''} />
            )}
          </Stat>
        </Card>

        <Card>
          <CardTitle title="Bourse et épargne" caption={`Investi sur le PEA ce mois, prévu ${formatEur(dca.target)}`} />
          <Amount cents={dca.actual} className="block text-3xl font-medium" />
          <Bar value={dca.actual} max={dca.target} />
          <Stat label="Saveback cumulé du mois">
            <Amount cents={b.saveback} />
          </Stat>
          <Stat label="Livret A, net du mois">
            <Amount cents={b.livret.net} sign className={b.livret.net < 0 ? 'text-loss' : ''} />
          </Stat>
          {livretBalance && (
            <Stat label={`Solde Livret A, attendu ${formatEur(livretExpected)}`}>
              <Amount
                cents={livretBalance.amount}
                className={livretBalance.amount < livretExpected ? 'text-warn' : ''}
              />
            </Stat>
          )}
          <div className="border-t pt-2.5">
            <p className="mb-2 text-xs text-muted-foreground">
              Tranches Livret A vers PEA · {b.tranches.length - tranchesLeft} sur {b.tranches.length}
            </p>
            <ol className="grid grid-cols-6 gap-1.5">
              {b.tranches.map((t) => (
                <li
                  key={t.label}
                  className={cn(
                    'rounded-md border px-1 py-1.5 text-center',
                    t.done && 'border-gain/40',
                    t.month === month && !t.done && 'border-warn/50',
                  )}
                >
                  <span className={cn('num flex items-center justify-center gap-0.5 text-[11px]', t.done ? 'text-gain' : 'text-foreground')}>
                    {t.done && <Check className="size-3" aria-label="faite" />}
                    {t.label}
                  </span>
                  <span className="num block text-[10px] text-muted-foreground">{shortMonth(t.month)}</span>
                </li>
              ))}
            </ol>
          </div>
        </Card>
      </div>

      {trend.length >= 2 && (
        <Card>
          <CardTitle
            title="Dépenses mois par mois"
            caption="Toutes catégories, hors exceptionnelles ; appuyez sur un mois pour l'afficher"
          />
          <TrendChart data={trend} month={month} current={todayIso().slice(0, 7)} onSelect={onSelectMonth} />
        </Card>
      )}

      <section>
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-medium">Dépenses par catégorie</h2>
          {averages.size > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="h-2.5 w-0.5 rounded-full bg-muted-foreground" aria-hidden />
              moyenne des mois précédents
            </p>
          )}
        </div>
        <ul className="divide-y rounded-xl border bg-card">
          {b.categories.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => openDrill(c.name, c.transactions)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-2.5 text-left text-sm transition-colors hover:bg-accent sm:grid-cols-[minmax(0,13rem)_1fr_auto]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <CategoryIcon category={settings.categories.find((x) => x.id === c.id)} />
                  <span className="truncate">{c.name}</span>
                  <span className="num text-xs text-muted-foreground">{c.transactions.length}</span>
                </span>
                {/* Sur téléphone, la barre passe sous le nom, sur toute la largeur. */}
                <span className="relative col-span-2 row-start-2 h-1 rounded-full bg-secondary sm:col-span-1 sm:row-start-1">
                  <span
                    className="block h-full rounded-full bg-foreground"
                    style={{ width: `${Math.max(c.actual / topCategory, 0) * 100}%` }}
                  />
                  {averages.has(c.id) && (
                    <span
                      className="absolute -top-1 h-3 w-0.5 -translate-x-1/2 rounded-full bg-muted-foreground"
                      style={{ left: `${Math.max(averages.get(c.id)! / topCategory, 0) * 100}%` }}
                      aria-hidden
                    />
                  )}
                </span>
                <span className="w-28 text-right">
                  <Amount cents={c.actual} />
                  {/* Un mois en cours n'est pas comparable à des mois complets : seul le repère reste. */}
                  {!live && <Versus actual={c.actual - (c.exceptional ?? 0)} average={averages.get(c.id)} />}
                  {c.exceptional ? (
                    <span className="block text-[11px] text-warn">
                      dont <Amount cents={c.exceptional} /> except.
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-medium">Réel et prévu</h2>
        <div className="rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="px-3 py-2.5 text-left font-normal sm:px-4">Ligne du budget</th>
                <th className="px-3 py-2.5 text-right font-normal sm:px-4">
                  Réel<span className="sm:hidden"> / prévu</span>
                </th>
                <th className="hidden px-4 py-2.5 text-right font-normal sm:table-cell">Prévu</th>
                <th className="px-3 py-2.5 text-right font-normal sm:px-4">Écart</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {b.lines.map((line) => (
                <LineRow key={line.id} line={line} onOpen={() => openDrill(line.name, line.transactions)} />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <DrillSheet drill={drill} open={drillOpen} onClose={() => setDrillOpen(false)} />
    </div>
  )
}

function LineRow({ line, onOpen }: { line: LineResult; onOpen: () => void }) {
  const gap = line.actual - line.target
  // Écart défavorable : moins que prévu pour un revenu ou une épargne, plus pour une dépense.
  const wantsMore = line.group === 'income' || line.group === 'savings'
  const bad = wantsMore ? gap < 0 : gap > 0
  return (
    <tr className="transition-colors hover:bg-accent">
      <th scope="row" className="p-0 text-left font-normal">
        <button type="button" onClick={onOpen} className="w-full px-3 py-2.5 text-left sm:px-4">
          {line.name}
          <span className="num ml-2 text-xs text-muted-foreground">{line.transactions.length}</span>
        </button>
      </th>
      <td className="px-3 py-2.5 text-right sm:px-4">
        <Amount cents={line.actual} />
        {/* Sur téléphone, le prévu passe sous le réel plutôt que dans sa propre colonne. */}
        <Amount cents={line.target} tone="muted" className="block text-xs sm:hidden" />
      </td>
      <td className="hidden px-4 py-2.5 text-right sm:table-cell">
        <Amount cents={line.target} tone="muted" />
      </td>
      <td className="px-3 py-2.5 text-right sm:px-4">
        <Amount
          cents={gap}
          sign
          className={gap === 0 ? 'text-muted-foreground' : bad ? 'text-loss' : 'text-gain'}
        />
      </td>
    </tr>
  )
}

/** Écart avec la moyenne des mois précédents, signalé seulement quand il est net. */
function Versus({ actual, average }: { actual: number; average: number | undefined }) {
  if (!average || average <= 0) return null
  const ratio = (actual - average) / average
  // En dessous de 20 % ou de 20 €, l'écart est du bruit : on ne le montre pas.
  if (Math.abs(ratio) < 0.2 || Math.abs(actual - average) < 2000) return null
  const up = ratio > 0
  const Icon = up ? ArrowUp : ArrowDown
  return (
    <span
      className={cn('flex items-center justify-end gap-0.5 text-[11px]', up ? 'text-loss' : 'text-gain')}
      title={`Moyenne des mois précédents : ${formatEur(average)}`}
    >
      <Icon className="size-3" aria-hidden />
      <span className="num">{Math.round(Math.abs(ratio) * 100)} %</span>
      <span className="sr-only">{up ? 'de plus' : 'de moins'} que la moyenne</span>
    </span>
  )
}

function Card({ children }: { children: React.ReactNode }) {
  return <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">{children}</section>
}

function CardTitle({ title, caption }: { title: string; caption: string }) {
  return (
    <div>
      <h2 className="text-sm font-medium">{title}</h2>
      <p className="text-xs text-muted-foreground">{caption}</p>
    </div>
  )
}

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm sm:text-base">{children}</dd>
    </div>
  )
}

function SplitButton({
  label,
  value,
  target,
  onClick,
}: {
  label: string
  value: number
  target: number
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="space-y-2 rounded-lg border px-3 py-2.5 text-left transition-colors hover:bg-accent active:scale-[0.99]"
    >
      <span className="flex items-baseline justify-between gap-3 text-xs">
        <span>{label}</span>
        <span>
          <Amount cents={value} className={cn('text-sm', target > 0 && value > target && 'text-loss')} />
          {target > 0 && <span className="num text-muted-foreground"> / {formatEur(target)}</span>}
        </span>
      </span>
      <Bar value={value} max={target} bare />
    </button>
  )
}

function Bar({ value, max, bare }: { value: number; max: number; bare?: boolean }) {
  // Un reste supérieur au budget (rien de consommé, ou un remboursement) s'affiche à 0 %.
  const ratio = max > 0 ? Math.max(value / max, 0) : 0
  return (
    <span className="flex items-center gap-2">
      <span className="h-1 flex-1 overflow-hidden rounded-full bg-secondary">
        <span
          className={cn(
            'block h-full rounded-full transition-[width] duration-500',
            ratio > 1 ? 'bg-loss' : 'bg-foreground',
          )}
          style={{ width: `${Math.min(Math.max(ratio, 0), 1) * 100}%` }}
        />
      </span>
      {!bare && <span className="num text-xs text-muted-foreground">{Math.round(ratio * 100)} %</span>}
    </span>
  )
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-sm">{children}</span>
    </div>
  )
}

function shortMonth(month: string): string {
  const [y, m] = month.split('-')
  return `${m}/${y.slice(2)}`
}
