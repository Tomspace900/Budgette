import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, FileUp, Sparkles, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { SwipeTabs } from '@/components/SwipeTabs'
import { classificationCandidates } from '@/domain/ai/classify'
import { computeMonth, DAILY, type LineResult } from '@/domain/budget'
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
/** Catégories visibles avant « Voir tout ». */
const TOP_CATEGORIES = 5
/** Au-delà, les relevés sont jugés anciens et l'Aperçu le signale. */
const STALE_DAYS = 7

export function OverviewView({
  month,
  months,
  onSelectMonth,
  onImport,
  onReview,
}: {
  month: string
  /** Mois couverts par les relevés, du plus ancien au plus récent. */
  months: string[]
  onSelectMonth: (month: string) => void
  /** Ouvre le choix de fichiers ; absent sur téléphone, où l'on n'importe pas. */
  onImport?: () => void
  /** Ouvre Opérations sur les opérations à classer. */
  onReview: () => void
}) {
  const transactions = useLedger((s) => s.transactions)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const imports = useLedger((s) => s.imports)
  const settings = useSettings()
  const [drill, setDrill] = useState<Drill | null>(null)
  const [drillOpen, setDrillOpen] = useState(false)
  const [allCategories, setAllCategories] = useState(false)
  const [quietLines, setQuietLines] = useState(false)
  const openDrill = (title: string, list: Transaction[]) => {
    setDrill({ title, transactions: list })
    setDrillOpen(true)
  }

  // Les mois sont des onglets en tête de l'Aperçu, le plus récent tout à droite ; sur téléphone,
  // un balayage du contenu passe au mois voisin.
  const tabs = useMemo(() => monthTabs(months), [months])

  // Flèches du clavier : mois précédent ou suivant.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [role=dialog]')) return
      const target = months[months.indexOf(month) + (e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0)]
      if (target && target !== month) onSelectMonth(target)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [months, month, onSelectMonth])

  const exceptionalSet = useMemo(() => new Set(exceptionalIds), [exceptionalIds])
  const b = useMemo(
    () => computeMonth(transactions, month, settings, exceptionalSet),
    [transactions, month, settings, exceptionalSet],
  )
  const pace = useMemo(
    () => computePace(b.envelope.transactions, b.envelope.target, month, todayIso()),
    [b, month],
  )
  const trend = useMemo(
    () => monthlySpending(transactions, months.slice(-TREND_MONTHS), settings, exceptionalSet),
    [transactions, months, settings, exceptionalSet],
  )
  const averages = useMemo(
    () => categoryAverages(transactions, month, months, settings, exceptionalSet),
    [transactions, month, months, settings, exceptionalSet],
  )
  const toClassify = useMemo(
    () => classificationCandidates(transactions, month, settings).length,
    [transactions, month, settings],
  )

  const startLabel = formatMonth(settings.startMonth).toLowerCase()
  const live = pace.status === 'current'
  const topCategory = Math.max(...b.categories.map((c) => Math.max(c.actual, averages.get(c.id) ?? 0)), 1)
  const categories = allCategories ? b.categories : b.categories.slice(0, TOP_CATEGORIES)
  // Un poste sans prévu ni réalisé n'apprend rien : replié sous la liste.
  const activeLines = b.lines.filter((l) => l.target !== 0 || l.actual !== 0)
  const idleLines = b.lines.filter((l) => l.target === 0 && l.actual === 0)
  const { cushion, realSavings: real } = b
  const lastStatement = imports.reduce((max, r) => (r.to > max ? r.to : max), '')
  // Tant que les relevés ne couvrent pas tout le mois, ce qui n'a pas encore été vu est attendu ;
  // un mois entièrement couvert affiche sa marge réelle.
  const covered = lastStatement >= `${month}-${String(pace.daysInMonth).padStart(2, '0')}`
  const toCome = covered ? [] : cushion.toCome
  const salaryToCome = covered ? 0 : cushion.salaryToCome
  const pending = toCome.reduce((s, x) => s + x.amount, 0)
  const margin = covered ? cushion.left : cushion.projected
  const anticipating = pending > 0 || salaryToCome > 0
  const stale = lastStatement !== '' && daysBetween(lastStatement, todayIso()) > STALE_DAYS

  return (
    <SwipeTabs label="Mois" tabs={tabs} value={month} onChange={onSelectMonth} scrollable>
      <div className="space-y-4">
        {(stale || toClassify > 0) && (
          <div className="flex flex-wrap gap-2">
            {stale && (
              <Banner icon={FileUp} onClick={onImport}>
                Relevés à jour au {formatShortDate(lastStatement)}
                {onImport ? ' · Importer' : ' · à importer sur ordinateur'}
              </Banner>
            )}
            {toClassify > 0 && (
              <Banner icon={AiSparkles} onClick={onReview}>
                <span className="num">{toClassify}</span> opération{toClassify > 1 ? 's' : ''} à classer
              </Banner>
            )}
          </div>
        )}

        <Card>
          <div>
            <h2 className="text-sm font-medium">
              {live ? "Dépensable aujourd'hui" : 'Reste sur le budget quotidien'}
            </h2>
            <Amount
              cents={live ? pace.perDay! : pace.left}
              className={cn('mt-1 block text-4xl font-medium sm:text-5xl', pace.left < 0 && 'text-loss')}
            />
            {/* Une seule ligne sous le chiffre ; la projection n'apparaît que quand elle alerte. */}
            <p className="mt-1 text-xs text-muted-foreground">
              {live ? (
                <>
                  <Amount cents={pace.left} /> restants sur <Amount cents={pace.target} /> ·{' '}
                  {pace.daysLeft} jour{pace.daysLeft > 1 ? 's' : ''}
                  {pace.projected! > pace.target && (
                    <span className="text-loss">
                      {' '}
                      · à ce rythme, <Amount cents={pace.projected!} /> en fin de mois
                    </span>
                  )}
                </>
              ) : (
                <>
                  <Amount cents={pace.spent} /> dépensés sur <Amount cents={pace.target} /> · mois clos
                </>
              )}
            </p>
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
            <CardTitle
              title="Marge"
              caption={anticipating ? `Prévisible en fin de mois, relevés au ${formatShortDate(lastStatement)}` : undefined}
            />
            <Amount cents={margin} className={cn('block text-3xl font-medium', margin < 0 && 'text-loss')} />

            {anticipating && (
              // La cascade explique l'écart entre le compte aujourd'hui et la marge annoncée.
              <dl className="space-y-1.5 border-t pt-2.5 text-xs">
                <Step label="Marge à ce jour" value={cushion.left} />
                {salaryToCome > 0 && <Step label="Salaire attendu" value={salaryToCome} sign />}
                {toCome.map((x) => (
                  <Step
                    key={x.id}
                    label={x.id === DAILY ? 'Reste du budget quotidien' : `${x.name}, pas encore passé`}
                    value={-x.amount}
                    sign
                  />
                ))}
              </dl>
            )}

            {cushion.yearlyReserved > 0 && (
              <p className="flex items-baseline justify-between gap-3 text-xs">
                <span className="text-muted-foreground">Mis de côté pour les dépenses annuelles</span>
                <Amount cents={cushion.yearlyReserved} />
              </p>
            )}
            {cushion.smoothed.charge !== 0 && (
              <RowButton onClick={() => openDrill('Dépenses lissées', cushion.smoothed.transactions)}>
                <span>
                  <span className="num">{cushion.smoothed.transactions.length}</span> dépense
                  {cushion.smoothed.transactions.length > 1 ? 's' : ''} lissée
                  {cushion.smoothed.transactions.length > 1 ? 's' : ''}, part du mois
                </span>
                <Amount cents={-cushion.smoothed.charge} sign />
              </RowButton>
            )}

            {margin < 0 && (
              <p className="flex items-start gap-2 text-xs text-loss">
                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                Marge dépassée de {formatEur(-margin)} : le mois coûte plus que le salaire.
              </p>
            )}

            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Marge cumulée</span>
              {cushion.cumulative === null ? (
                <span className="text-muted-foreground">dès {startLabel}</span>
              ) : (
                <Amount
                  cents={cushion.cumulative + margin}
                  className={cn('text-sm', cushion.cumulative + margin < 0 && 'text-loss')}
                />
              )}
            </div>
          </Card>

          <Card>
            <CardTitle title="Épargne réelle" caption={live ? 'À ce jour' : undefined} />
            <div className="flex items-baseline justify-between gap-3">
              <Amount cents={real.net} sign className={cn('text-3xl font-medium', real.net < 0 && 'text-loss')} />
              {real.rate !== null && <Percent value={real.rate} />}
            </div>
            <dl className="space-y-1.5 border-t pt-2.5 text-xs">
              <Step label="Salaire" value={real.salary} />
              <Step label="Dépenses" value={-real.spent} sign />
            </dl>
            {(real.otherIncome.transactions.length > 0 || b.exceptional.transactions.length > 0) && (
              <div className="grid gap-2 border-t pt-2.5">
                {real.otherIncome.transactions.length > 0 && (
                  <RowButton onClick={() => openDrill('Autres revenus', real.otherIncome.transactions)}>
                    <span>Autres revenus, hors budget</span>
                    <Amount cents={real.otherIncome.total} sign tone="auto" />
                  </RowButton>
                )}
                {b.exceptional.transactions.length > 0 && (
                  <RowButton onClick={() => openDrill('Exceptionnelles', b.exceptional.transactions)}>
                    <span>dont exceptionnelles, hors budget</span>
                    <Amount cents={b.exceptional.total} sign tone="muted" />
                  </RowButton>
                )}
              </div>
            )}
            {real.year && real.year.exceptional.transactions.length > 0 && (
              <RowButton onClick={() => openDrill('Exceptionnelles depuis janvier', real.year!.exceptional.transactions)}>
                <span>Exceptionnelles depuis janvier</span>
                <Amount cents={real.year.exceptional.total} sign tone="muted" />
              </RowButton>
            )}
            {real.year && (
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-muted-foreground">Depuis janvier</span>
                <span className="flex items-baseline gap-2">
                  <Amount cents={real.year.net} sign className={cn('text-sm', real.year.net < 0 && 'text-loss')} />
                  {real.year.rate !== null && <Percent value={real.year.rate} />}
                </span>
              </div>
            )}
          </Card>
        </div>

        {trend.length >= 2 && (
          <Card>
            <CardTitle title="Dépenses mois par mois" caption="Hors exceptionnelles et lissées" />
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
            {categories.map((c) => (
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
                  <span className="relative col-span-2 row-start-2 h-1 rounded-full bg-secondary sm:col-span-1 sm:col-start-2 sm:row-start-1">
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
                        dont <Amount cents={c.exceptional} /> hors mois
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
            {b.categories.length > TOP_CATEGORIES && (
              <li>
                <MoreButton open={allCategories} onClick={() => setAllCategories((v) => !v)}>
                  {allCategories ? 'Moins de catégories' : `Voir les ${b.categories.length} catégories`}
                </MoreButton>
              </li>
            )}
          </ul>
        </section>

        <section>
          <h2 className="mb-2 text-sm font-medium">Réel et prévu</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {activeLines.map((line) => (
              <LineRow
                key={line.id}
                line={line}
                // Pas encore passé : un écart ici serait une fausse économie.
                upcoming={toCome.some((x) => x.id === line.id) || (line.id === 'salary' && salaryToCome > 0)}
                onOpen={() => openDrill(line.name, line.transactions)}
              />
            ))}
            {idleLines.length > 0 && (
              <li>
                <MoreButton open={quietLines} onClick={() => setQuietLines((v) => !v)}>
                  {idleLines.length} poste{idleLines.length > 1 ? 's' : ''} sans prévu ni mouvement
                </MoreButton>
                {quietLines && (
                  <p className="px-4 pb-3 text-xs text-muted-foreground">
                    {idleLines.map((l) => l.name).join(', ')}
                  </p>
                )}
              </li>
            )}
          </ul>
        </section>

        <DrillSheet drill={drill} open={drillOpen} onClose={() => setDrillOpen(false)} />
      </div>
    </SwipeTabs>
  )
}

/** Ligne du budget : réel, prévu et écart, sur deux lignes pour tenir sur téléphone. */
function LineRow({ line, upcoming, onOpen }: { line: LineResult; upcoming: boolean; onOpen: () => void }) {
  if (line.yearly) return <YearlyRow line={line} yearly={line.yearly} onOpen={onOpen} />
  const gap = line.actual - line.target
  // Écart défavorable : moins que prévu pour un revenu ou une épargne, plus pour une dépense.
  const wantsMore = line.group === 'income' || line.group === 'savings'
  const bad = wantsMore ? gap < 0 : gap > 0
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-accent"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate">{line.name}</span>
          <span className="text-xs text-muted-foreground">
            <Amount cents={line.actual} className="text-foreground" /> sur <Amount cents={line.target} />
          </span>
        </span>
        {upcoming ? (
          <span className="text-xs text-muted-foreground">à venir</span>
        ) : (
          <Amount
            cents={gap}
            sign
            className={cn('text-sm', gap === 0 ? 'text-muted-foreground' : bad ? 'text-loss' : 'text-gain')}
          />
        )}
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </button>
    </li>
  )
}

/** Dépense annuelle : sa part du mois, ce qui est payé, et sa réserve (négative : une avance). */
function YearlyRow({
  line,
  yearly,
  onOpen,
}: {
  line: LineResult
  yearly: NonNullable<LineResult['yearly']>
  onOpen: () => void
}) {
  const reserve = yearly.reserve ?? 0
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-accent"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate">{line.name}</span>
          <span className="text-xs text-muted-foreground">
            <Amount cents={line.target} /> par mois sur <Amount cents={yearly.annual} /> par an
            {line.actual !== 0 && (
              <>
                {' '}
                · <Amount cents={line.actual} className="text-foreground" /> payés ce mois
              </>
            )}
          </span>
        </span>
        <span className="text-right">
          <Amount cents={reserve} sign className={cn('block text-sm', reserve < 0 ? 'text-loss' : 'text-muted-foreground')} />
          <span className="block text-[11px] text-muted-foreground">{reserve < 0 ? 'avance' : 'réserve'}</span>
        </span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </button>
    </li>
  )
}

/** Signal en tête d'Aperçu : relevés anciens, opérations à classer. */
function Banner({
  icon: Icon,
  onClick,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>
  onClick?: () => void
  children: React.ReactNode
}) {
  const content = (
    <>
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span>{children}</span>
      {onClick && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
    </>
  )
  const className = 'flex min-h-9 items-center gap-2 rounded-full border bg-card px-3.5 text-xs'
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(className, 'transition-colors hover:bg-accent active:scale-[0.98]')}>
      {content}
    </button>
  ) : (
    <p className={className}>{content}</p>
  )
}

function Step({ label, value, sign }: { label: string; value: number; sign?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="truncate text-muted-foreground">{label}</dt>
      <dd>
        <Amount cents={value} sign={sign} />
      </dd>
    </div>
  )
}

function RowButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      // Libellé à gauche, montant et chevron à droite.
      className="flex min-h-10 w-full items-center gap-3 rounded-lg border px-3 text-left text-xs transition-colors hover:bg-accent active:scale-[0.99] [&>*:first-child]:flex-1"
    >
      {children}
      <ChevronRight className="-mr-1 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  )
}

function MoreButton({ open, onClick, children }: { open: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onClick}
      className="flex min-h-10 w-full items-center justify-center gap-1.5 px-4 text-xs text-muted-foreground transition-colors hover:text-foreground"
    >
      {children}
      <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
    </button>
  )
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

function formatShortDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' })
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

/** Part des revenus épargnée. */
function Percent({ value }: { value: number }) {
  return (
    <span className={cn('num text-xs', value < 0 ? 'text-loss' : 'text-muted-foreground')}>
      {Math.round(value * 100)} %
    </span>
  )
}

function Card({ children }: { children: React.ReactNode }) {
  return <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">{children}</section>
}

function CardTitle({ title, caption }: { title: string; caption?: string }) {
  return (
    <div>
      <h2 className="text-sm font-medium">{title}</h2>
      {caption && <p className="text-xs text-muted-foreground">{caption}</p>}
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

/** Étincelle en violet : la tâche revient à l'IA. */
function AiSparkles({ className }: { className?: string }) {
  return <Sparkles className={cn(className, 'text-ai')} />
}

/**
 * Libellés des onglets de mois : « Mars », avec l'année en janvier et sur le plus ancien pour
 * se repérer dans le temps (« Janv. 2026 »).
 */
function monthTabs(months: string[]): { id: string; label: string }[] {
  return months.map((m, i) => {
    const [y, mo] = m.split('-').map(Number)
    const date = new Date(Date.UTC(y, mo - 1, 1))
    const withYear = mo === 1 || i === 0
    const name = new Intl.DateTimeFormat('fr-FR', { month: withYear ? 'short' : 'long', timeZone: 'UTC' }).format(date)
    const label = name.charAt(0).toUpperCase() + name.slice(1)
    return { id: m, label: withYear ? `${label} ${y}` : label }
  })
}
