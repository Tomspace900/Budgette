import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, FileUp, Link2, Sparkles, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { SwipeTabs } from '@/components/SwipeTabs'
import { bankDisplayName } from '@/domain/banks'
import { classificationCandidates } from '@/domain/ai/classify'
import { computeBase, type LineResult, type MonthBudget } from '@/domain/budget'
import { formatMonth } from '@/domain/budgetMonth'
import { formatEur } from '@/domain/money'
import { computePace, todayIso } from '@/domain/pace'
import { buildMonthSankey, type SankeyMode } from '@/domain/sankey'
import { trackingStart } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { useCoherence, useMonthView } from '@/data/ledger'
import { accessAlerts, useBankStatus } from '@/features/settings/connection'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { type Drill, DrillSheet } from './DrillSheet'
import { FlowSankey } from './FlowSankey'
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
  /** Ouvre les comptes dans Réglages. */
  onImport: () => void
  /** Ouvre Opérations sur les opérations à classer. */
  onReview: () => void
}) {
  const monthIndex = months.indexOf(month)
  const neighbors = useMemo(
    (): readonly [string | undefined, string | undefined] => [
      monthIndex > 0 ? months[monthIndex - 1] : undefined,
      monthIndex >= 0 && monthIndex < months.length - 1 ? months[monthIndex + 1] : undefined,
    ],
    [months, monthIndex],
  )
  const { displayMonth, transactions, ytdExceptional } = useMonthView(month, neighbors)
  const { report: coherence } = useCoherence()
  const monthSummaries = useLedger((s) => s.monthSummaries)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const imports = useLedger((s) => s.imports)
  const settings = useSettings()
  const bankStatus = useBankStatus()
  const [now] = useState(() => Date.now())
  const accesses = accessAlerts(settings.accounts ?? [], bankStatus, now)
  const [drill, setDrill] = useState<Drill | null>(null)
  const [drillOpen, setDrillOpen] = useState(false)
  const [allCategories, setAllCategories] = useState(false)
  const [quietLines, setQuietLines] = useState(false)
  const [sankeyMode, setSankeyMode] = useState<SankeyMode>('posts')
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
  const lastStatement = imports.reduce((max, r) => (r.to > max ? r.to : max), '')
  const b = useMemo((): MonthBudget => {
    const base = computeBase(transactions, displayMonth, settings, exceptionalSet)
    const start = trackingStart(settings)
    let cumulative: number | null = null
    if (start !== undefined && displayMonth >= start) {
      cumulative = 0
      for (const s of monthSummaries) {
        if (s.month < start || s.month >= displayMonth) continue
        cumulative += s.cushionLeft
      }
    }
    let income = 0
    let net = 0
    for (const s of monthSummaries) {
      if (s.month.slice(0, 4) !== displayMonth.slice(0, 4) || s.month > displayMonth) continue
      if (s.month === displayMonth) {
        income += base.realSavings.expectedIncome + base.realSavings.otherIncome.total
        net += base.realSavings.net
      } else {
        income += s.expectedIncome + s.otherIncomeTotal
        net += s.realSavingsNet
      }
    }
    const yearExc = ytdExceptional.filter((t) => exceptionalSet.has(t.id))
    const year = {
      net,
      rate: income > 0 ? net / income : null,
      exceptional: { total: yearExc.reduce((s, t) => s + t.amount, 0), transactions: yearExc },
    }
    return { ...base, cushion: { ...base.cushion, cumulative }, realSavings: { ...base.realSavings, year } }
  }, [transactions, ytdExceptional, monthSummaries, displayMonth, settings, exceptionalSet])
  const pace = useMemo(
    () => computePace(b.envelope.transactions, b.envelope.target, displayMonth, todayIso(), lastStatement || undefined),
    [b, displayMonth, lastStatement],
  )
  const trend = useMemo(
    () => monthSummaries.slice(-TREND_MONTHS).map((s) => ({ month: s.month, spent: s.spent, budget: s.budget })),
    [monthSummaries],
  )
  const sankey = useMemo(() => buildMonthSankey(b, settings, sankeyMode), [b, settings, sankeyMode])
  const averages = useMemo(() => {
    const previous = monthSummaries.filter((s) => s.month < displayMonth).slice(-3)
    if (previous.length === 0) return new Map<string, number>()
    const totals = new Map<string, number>()
    for (const s of previous) {
      for (const [id, value] of Object.entries(s.categorySpent)) {
        totals.set(id, (totals.get(id) ?? 0) + value)
      }
    }
    return new Map([...totals].map(([id, total]) => [id, Math.round(total / previous.length)]))
  }, [monthSummaries, displayMonth])
  const toClassify = useMemo(
    () => classificationCandidates(transactions, displayMonth, settings).length,
    [transactions, displayMonth, settings],
  )

  const start = trackingStart(settings)
  const live = pace.status === 'current'
  const topCategory = Math.max(...b.categories.map((c) => Math.max(c.actual, averages.get(c.id) ?? 0)), 1)
  const categories = allCategories ? b.categories : b.categories.slice(0, TOP_CATEGORIES)
  // Un poste sans prévu ni réalisé n'apprend rien : replié sous la liste.
  const activeLines = b.lines.filter((l) => l.target !== 0 || l.actual !== 0)
  const idleLines = b.lines.filter((l) => l.target === 0 && l.actual === 0)
  const { cushion, realSavings: real } = b
  const margin = cushion.left
  const stale = lastStatement !== '' && daysBetween(lastStatement, todayIso()) > STALE_DAYS

  return (
    <SwipeTabs label="Mois" tabs={tabs} value={month} onChange={onSelectMonth} scrollable>
      <div className="space-y-4">
        {(stale || toClassify > 0 || accesses.length > 0 || coherence?.hasIssues) && (
          <div className="flex flex-wrap gap-2">
            {coherence?.hasIssues && (
              <Banner icon={AlertIcon} onClick={onImport}>
                <span className="num">{coherence.issueCount}</span> écart{coherence.issueCount > 1 ? 's' : ''} de cohérence · Vérifier
              </Banner>
            )}
            {accesses.map((a) => (
              <Banner key={a.bank} icon={Link2} onClick={onImport}>
                Accès {bankDisplayName(a.bank, a.name)} {a.access === 'expired' ? 'expiré' : `jusqu'au ${formatShortDate(a.validUntil.slice(0, 10))}`} · Renouveler
              </Banner>
            ))}
            {stale && (
              <Banner icon={FileUp} onClick={onImport}>
                Relevés à jour au {formatShortDate(lastStatement)} · Importer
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
            <CardTitle title="Marge" caption={live ? 'À ce jour' : undefined} />
            <Amount cents={margin} className={cn('block text-3xl font-medium', margin < 0 && 'text-loss')} />
            <dl className="border-t pt-2.5 text-xs">
              <Step label="Prévue au budget" value={cushion.target} />
            </dl>

            {margin < 0 && (
              <p className="flex items-start gap-2 text-xs text-loss">
                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                Marge dépassée de {formatEur(-margin)} : le mois coûte plus que les revenus.
              </p>
            )}

            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Marge cumulée</span>
              {cushion.cumulative === null ? (
                <span className="text-muted-foreground">{start ? `dès ${formatMonth(start).toLowerCase()}` : 'aucun budget'}</span>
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
              <Step label="Revenus prévus" value={real.expectedIncome} />
              <Step label="Dépenses" value={-real.spent} sign />
            </dl>
            {(real.otherIncome.transactions.length > 0 || b.exceptional.transactions.length > 0) && (
              <div className="grid gap-2 border-t pt-2.5">
                {real.otherIncome.transactions.length > 0 && (
                  <RowButton onClick={() => openDrill('Autres revenus', real.otherIncome.transactions)}>
                    <span>Autres revenus</span>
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

        {sankey && (
          <Card>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-medium">Flux du mois</h2>
              <div role="group" aria-label="Vue des flux" className="inline-flex rounded-lg bg-secondary p-0.5 text-xs">
                {(['posts', 'categories'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={sankeyMode === mode}
                    onClick={() => setSankeyMode(mode)}
                    className={cn(
                      'rounded-md px-2.5 py-1 transition-colors',
                      sankeyMode === mode
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {mode === 'posts' ? 'Postes' : 'Catégories'}
                  </button>
                ))}
              </div>
            </div>
            <FlowSankey graph={sankey} onSelect={openDrill} />
          </Card>
        )}

        {trend.length >= 2 && (
          <Card>
            <CardTitle title="Dépenses mois par mois" caption="Hors exceptionnelles, annuelles au 1/12" />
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
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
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
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {activeLines.map((line) => (
              <LineRow
                key={line.id}
                line={line}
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
function LineRow({ line, onOpen }: { line: LineResult; onOpen: () => void }) {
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
            {/* Annuelle : la cible du mois est son 1/12, le réel les parts de ses paiements. */}
            {line.yearly && (
              <>
                {' '}
                · <Amount cents={line.yearly.annual} /> par an
              </>
            )}
          </span>
        </span>
        <Amount
          cents={gap}
          sign
          className={cn('text-sm', gap === 0 ? 'text-muted-foreground' : bad ? 'text-loss' : 'text-gain')}
        />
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

/** Alerte en rouge : écart de cohérence comptable. */
function AlertIcon({ className }: { className?: string }) {
  return <TriangleAlert className={cn(className, 'text-loss')} />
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
