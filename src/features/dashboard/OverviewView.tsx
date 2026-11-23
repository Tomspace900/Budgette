import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, FileUp, Link2, Sparkles, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon, ICON_COMPONENTS } from '@/components/CategoryIcon'
import { SwipeTabs } from '@/components/SwipeTabs'
import { bankDisplayName } from '@/domain/banks'
import { classificationCandidates } from '@/domain/ai/classify'
import { computeBase, type MonthBudget } from '@/domain/budget'
import { formatMonth } from '@/domain/budgetMonth'
import { categoryColor, categoryStyle } from '@/domain/categoryStyle'
import { formatEur } from '@/domain/money'
import { computePace, todayIso } from '@/domain/pace'
import { buildMonthSankey, ENVELOPE_COLORS, type SankeyMode } from '@/domain/sankey'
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
import { SavingsWaterfall } from './SavingsWaterfall'
import { TrendChart } from './TrendChart'
import { VarianceList } from './VarianceList'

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
  const [sankeyMode, setSankeyMode] = useState<SankeyMode>('categories')
  const [sankeyHover, setSankeyHover] = useState<string | null>(null)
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
    return () => {
      window.removeEventListener('keydown', onKey)
    }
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

  const categoryById = useMemo(
    () => new Map(settings.categories.map((c) => [c.id, c])),
    [settings.categories],
  )
  const topSankeyCatIds = useMemo(() => {
    if (!sankey || sankey.mode !== 'categories') return new Set<string>()
    return new Set(sankey.outputs.map((n) => n.categoryId).filter((id): id is string => Boolean(id)))
  }, [sankey])

  const start = trackingStart(settings)
  const live = pace.status === 'current'
  const idealAtRef = pace.target > 0 ? Math.round((pace.target * pace.refDay) / pace.daysInMonth) : 0
  const paceDelta = live ? pace.spent - idealAtRef : pace.spent - pace.target
  const timeMarkerPct = live && pace.refDay > 0 ? (pace.refDay / pace.daysInMonth) * 100 : undefined

  const topCategory = Math.max(...b.categories.map((c) => Math.max(c.actual, averages.get(c.id) ?? 0)), 1)
  const categories = allCategories ? b.categories : b.categories.slice(0, TOP_CATEGORIES)
  const maxPostAmount = sankey ? Math.max(...sankey.outputs.map((n) => n.amount), 1) : 1

  const activeLines = b.lines.filter((l) => l.target !== 0 || l.actual !== 0)
  const idleLines = b.lines.filter((l) => l.target === 0 && l.actual === 0)
  const envelopeIds = b.envelope.parts.map((p) => p.id)

  const { cushion, realSavings: real } = b
  const margin = cushion.left
  const marginTone =
    margin < 0 ? 'text-loss' : margin >= cushion.target ? 'text-gain' : 'text-warn'
  const totalCumul = cushion.cumulative === null ? null : cushion.cumulative + margin

  const totalIncome = real.expectedIncome + real.otherIncome.total
  const excSpent = 0 - b.exceptional.total
  const regularSpent = real.spent - excSpent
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

        {/* BLOC 1A : Budget quotidien & Rythme */}
        <Card>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-xs text-muted-foreground">
                {live ? "Dépensable aujourd'hui" : 'Reste sur le budget quotidien'}
              </h2>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-2.5">
                <Amount
                  cents={live ? pace.perDay! : pace.left}
                  className={cn('text-3xl font-semibold tracking-tight sm:text-4xl', pace.left < 0 && 'text-loss')}
                />
                {pace.target > 0 && pace.refDay > 0 && (
                  <span
                    className={cn(
                      'num rounded-full px-2 py-0.5 text-xs font-medium',
                      paceDelta > 0 ? 'bg-loss/15 text-loss' : 'bg-gain/15 text-gain',
                    )}
                  >
                    {paceDelta === 0
                      ? live
                        ? 'Dans le rythme'
                        : 'À la cible'
                      : `${formatEur(paceDelta, { sign: true })} ${
                          live
                            ? paceDelta > 0
                              ? 'au-dessus du rythme'
                              : 'sous le rythme'
                            : paceDelta > 0
                              ? 'au-dessus'
                              : 'sous le budget'
                        }`}
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {live ? (
                <>
                  <span>
                    <Amount cents={pace.left} /> restants / <Amount cents={pace.target} />
                  </span>
                  <span>·</span>
                  <span>
                    {pace.daysLeft} jour{pace.daysLeft > 1 ? 's' : ''}
                  </span>
                </>
              ) : (
                <>
                  <span>
                    <Amount cents={pace.spent} /> / <Amount cents={pace.target} />
                  </span>
                  <span>·</span>
                  <span>mois clos</span>
                </>
              )}
            </div>
          </div>

          <PaceChart pace={pace} month={month} />

          {b.envelope.parts.length > 0 && (
            <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
              {b.envelope.parts.map((part, i) => (
                <SplitButton
                  key={part.id}
                  label={part.name}
                  value={part.actual}
                  target={part.target}
                  color={ENVELOPE_COLORS[i % ENVELOPE_COLORS.length]}
                  timeMarkerPct={timeMarkerPct}
                  onClick={() => openDrill(part.name, part.transactions)}
                />
              ))}
            </div>
          )}
        </Card>

        {/* BLOC 2 : Marge (2A Jauge) + Épargne réelle (2B Waterfall) */}
        <div className="grid gap-4 lg:grid-cols-2">
          {/* 2A : Marge du mois */}
          <Card className="flex flex-col justify-between gap-3 space-y-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-medium text-muted-foreground">Marge du mois</h2>
              {totalCumul === null ? (
                <span className="text-[11px] text-muted-foreground">
                  {start ? `dès ${formatMonth(start).toLowerCase()}` : 'aucun budget'}
                </span>
              ) : (
                <span
                  className={cn(
                    'num rounded-full px-2 py-0.5 text-xs font-medium',
                    totalCumul < 0 ? 'bg-loss/15 text-loss' : 'bg-gain/15 text-gain',
                  )}
                >
                  Cumul {formatEur(totalCumul, { sign: true })}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-baseline gap-2">
              <Amount cents={margin} sign className={cn('text-3xl font-semibold tracking-tight', marginTone)} />
              {cushion.target > 0 && (
                <span className="text-xs text-muted-foreground">
                  / <Amount cents={cushion.target} /> prévus
                </span>
              )}
            </div>

            <CushionGauge margin={margin} target={cushion.target} />

            {margin < 0 && (
              <p className="flex items-start gap-1.5 text-xs text-loss">
                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                Marge dépassée de {formatEur(-margin)} : le mois coûte plus que les revenus.
              </p>
            )}
          </Card>

          {/* 2B : Épargne réelle + Waterfall */}
          <Card className="flex flex-col justify-between gap-2.5 space-y-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-medium text-muted-foreground">Épargne réelle</h2>
              {real.year && (
                <span className="num rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
                  Année {formatEur(real.year.net, { sign: true })}
                  {real.year.rate !== null && ` · ${Math.round(real.year.rate * 100)} %`}
                </span>
              )}
            </div>

            <div className="flex items-baseline gap-2">
              <Amount
                cents={real.net}
                sign
                className={cn('text-3xl font-semibold tracking-tight', real.net < 0 ? 'text-loss' : 'text-gain')}
              />
              {real.rate !== null && (
                <span
                  className={cn(
                    'num rounded-full px-2 py-0.5 text-xs font-medium',
                    real.rate < 0 ? 'bg-loss/15 text-loss' : 'bg-gain/15 text-gain',
                  )}
                >
                  {Math.round(real.rate * 100)} %
                </span>
              )}
            </div>

            <SavingsWaterfall
              income={totalIncome}
              regularSpent={regularSpent}
              excSpent={excSpent}
              net={real.net}
              onClickIncome={() => {
                const list = [
                  ...b.lines.filter((l) => l.group === 'income').flatMap((l) => l.transactions),
                  ...real.otherIncome.transactions,
                ]
                if (list.length > 0) openDrill('Revenus', list)
              }}
              onClickSpent={() => {
                const list = b.lines.filter((l) => l.group === 'expense').flatMap((l) => l.transactions)
                if (list.length > 0) openDrill('Dépenses', list)
              }}
              onClickExceptional={
                b.exceptional.transactions.length > 0
                  ? () => openDrill('Exceptionnelles', b.exceptional.transactions)
                  : undefined
              }
            />

            {(real.otherIncome.transactions.length > 0 ||
              b.exceptional.transactions.length > 0 ||
              (real.year && real.year.exceptional.transactions.length > 0)) && (
              <div className="flex flex-wrap gap-1.5 border-t pt-2.5">
                {real.otherIncome.transactions.length > 0 && (
                  <DrillChip onClick={() => openDrill('Autres revenus', real.otherIncome.transactions)}>
                    <span>Autres revenus</span>
                    <Amount cents={real.otherIncome.total} sign tone="auto" />
                  </DrillChip>
                )}
                {b.exceptional.transactions.length > 0 && (
                  <DrillChip onClick={() => openDrill('Exceptionnelles', b.exceptional.transactions)}>
                    <span>Exceptionnelles</span>
                    <Amount cents={b.exceptional.total} sign className="text-warn" />
                  </DrillChip>
                )}
                {real.year && real.year.exceptional.transactions.length > 0 && (
                  <DrillChip
                    onClick={() => openDrill('Exceptionnelles depuis janvier', real.year!.exceptional.transactions)}
                  >
                    <span>Exc. année</span>
                    <Amount cents={real.year.exceptional.total} sign tone="muted" />
                  </DrillChip>
                )}
              </div>
            )}
          </Card>
        </div>

        {/* BLOC 3A : Flux & Dépenses du mois fusionnés */}
        {(sankey || b.categories.length > 0) && (
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">Flux & Dépenses du mois</h2>
              <div role="group" aria-label="Vue des flux" className="inline-flex rounded-lg bg-secondary p-0.5 text-xs">
                {(['categories', 'posts'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={sankeyMode === mode}
                    onClick={() => {
                      setSankeyMode(mode)
                      setSankeyHover(null)
                    }}
                    className={cn(
                      'rounded-md px-2.5 py-1 transition-colors',
                      sankeyMode === mode
                        ? 'bg-card font-medium text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {mode === 'categories' ? 'Catégories' : 'Postes'}
                  </button>
                ))}
              </div>
            </div>

            {sankey && (
              <FlowSankey
                graph={sankey}
                hoveredId={sankeyHover}
                onHover={setSankeyHover}
                onSelect={openDrill}
              />
            )}

            {/* Liste synchronisée en dessous du Sankey */}
            {sankeyMode === 'categories' && b.categories.length > 0 && (
              <div className="border-t pt-3" onPointerLeave={() => setSankeyHover(null)}>
                <ul className="space-y-1">
                  {categories.map((c) => {
                    const catDef = categoryById.get(c.id)
                    const style = categoryStyle(catDef)
                    const color = categoryColor(style.color)
                    const linkedId = topSankeyCatIds.has(c.id) ? `out:cat:${c.id}` : 'out:cat:other'
                    const isHighlighted = sankeyHover === linkedId
                    const isDimmed =
                      sankeyHover !== null && sankeyHover.startsWith('out:cat:') && sankeyHover !== linkedId
                    const avg = averages.get(c.id)
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => openDrill(c.name, c.transactions)}
                          onPointerEnter={(e) => {
                            if (e.pointerType === 'mouse') setSankeyHover(linkedId)
                          }}
                          className={cn(
                            'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-lg px-2 py-1.5 text-left text-xs transition-[background-color,opacity] duration-150 hover:bg-accent/60 sm:grid-cols-[minmax(0,12rem)_1fr_auto]',
                            isHighlighted && 'bg-accent',
                            isDimmed && 'opacity-45',
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <CategoryIcon category={catDef} />
                            <span className="truncate font-medium text-foreground">{c.name}</span>
                            <span className="num text-[11px] text-muted-foreground">{c.transactions.length}</span>
                            {c.exceptional ? (
                              <span className="shrink-0 rounded-full bg-warn/15 px-1.5 py-0.5 text-[10px] font-medium text-warn">
                                Exc.
                              </span>
                            ) : null}
                          </span>

                          <span className="relative col-span-2 row-start-2 h-2 rounded-full bg-secondary sm:col-span-1 sm:col-start-2 sm:row-start-1">
                            <span
                              className="block h-full rounded-full"
                              style={{
                                width: `${Math.max(c.actual / topCategory, 0) * 100}%`,
                                backgroundColor: color,
                              }}
                            />
                            {avg !== undefined && (
                              <span
                                className="absolute -top-0.5 -bottom-0.5 w-0.5 -translate-x-1/2 rounded bg-foreground/70"
                                style={{ left: `${Math.max(avg / topCategory, 0) * 100}%` }}
                                aria-hidden
                              />
                            )}
                          </span>

                          <span className="flex items-center justify-end gap-1.5">
                            {!live && <VersusPill actual={c.actual - (c.exceptional ?? 0)} average={avg} />}
                            <Amount cents={c.actual} className="font-medium text-foreground" />
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {b.categories.length > TOP_CATEGORIES && (
                  <div className="mt-1">
                    <MoreButton open={allCategories} onClick={() => setAllCategories((v) => !v)}>
                      {allCategories ? 'Moins de catégories' : `Voir les ${b.categories.length} catégories`}
                    </MoreButton>
                  </div>
                )}
              </div>
            )}

            {sankeyMode === 'posts' && sankey && (
              <div className="border-t pt-3" onPointerLeave={() => setSankeyHover(null)}>
                <ul className="space-y-1">
                  {sankey.outputs.map((node) => {
                    const clickable = node.transactions.length > 0
                    const isHighlighted = sankeyHover === node.id
                    const isDimmed = sankeyHover !== null && sankeyHover !== node.id
                    const Icon = node.icon ? ICON_COMPONENTS[node.icon] : null
                    const rowClass = cn(
                      'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-lg px-2 py-1.5 text-left text-xs transition-[background-color,opacity] duration-150 sm:grid-cols-[minmax(0,12rem)_1fr_auto]',
                      clickable && 'hover:bg-accent/60',
                      isHighlighted && 'bg-accent',
                      isDimmed && 'opacity-45',
                    )
                    const content = (
                      <>
                        <span className="flex min-w-0 items-center gap-2">
                          {Icon ? (
                            <Icon className="size-3.5 shrink-0" style={{ color: node.color }} aria-hidden />
                          ) : (
                            <span
                              className="size-2 shrink-0 rounded-full"
                              style={{ backgroundColor: node.color }}
                              aria-hidden
                            />
                          )}
                          <span className="truncate font-medium text-foreground">{node.label}</span>
                          {node.transactions.length > 0 && (
                            <span className="num text-[11px] text-muted-foreground">{node.transactions.length}</span>
                          )}
                        </span>

                        <span className="relative col-span-2 row-start-2 h-2 rounded-full bg-secondary sm:col-span-1 sm:col-start-2 sm:row-start-1">
                          <span
                            className="block h-full rounded-full"
                            style={{
                              width: `${Math.max((node.amount / maxPostAmount) * 100, 1)}%`,
                              backgroundColor: node.color,
                            }}
                          />
                        </span>

                        <span className="flex items-center justify-end gap-2">
                          <span className="num text-[11px] text-muted-foreground">
                            {Math.round((node.amount / sankey.total) * 100)} %
                          </span>
                          <Amount cents={node.amount} className="font-medium text-foreground" />
                        </span>
                      </>
                    )
                    return (
                      <li key={node.id}>
                        {clickable ? (
                          <button
                            type="button"
                            onClick={() => openDrill(node.label, node.transactions)}
                            onPointerEnter={(e) => {
                              if (e.pointerType === 'mouse') setSankeyHover(node.id)
                            }}
                            className={rowClass}
                          >
                            {content}
                          </button>
                        ) : (
                          <div
                            onPointerEnter={(e) => {
                              if (e.pointerType === 'mouse') setSankeyHover(node.id)
                            }}
                            className={rowClass}
                          >
                            {content}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </Card>
        )}

        {/* BLOC 4B : Réel vs Prévu — Barres divergentes ± */}
        <VarianceList
          activeLines={activeLines}
          idleLines={idleLines}
          envelopeIds={envelopeIds}
          live={live}
          onSelect={openDrill}
        />

        {/* BLOC 5A : Dépenses mois par mois (tout en bas) */}
        {trend.length >= 2 && (
          <Card>
            <TrendChart data={trend} month={month} current={todayIso().slice(0, 7)} onSelect={onSelectMonth} />
          </Card>
        )}

        <DrillSheet drill={drill} open={drillOpen} onClose={() => setDrillOpen(false)} />
      </div>
    </SwipeTabs>
  )
}

/** Jauge horizontale de la marge avec repère de cible et gestion propre des marges négatives. */
function CushionGauge({ margin, target }: { margin: number; target: number }) {
  const delta = margin - target
  const deltaTone = margin < 0 ? 'text-loss' : delta >= 0 ? 'text-gain' : 'text-warn'

  if (margin < 0) {
    const negSpan = Math.abs(margin)
    const posSpan = Math.max(target, negSpan * 0.4, 1)
    const totalSpan = negSpan + posSpan
    const zeroPct = (negSpan / totalSpan) * 100
    const targetPct = target > 0 ? ((negSpan + target) / totalSpan) * 100 : null

    return (
      <div className="space-y-1.5 pt-1">
        <div className="relative h-2.5 rounded-full bg-secondary">
          <div
            className="h-full rounded-l-full bg-loss"
            style={{ width: `${zeroPct}%` }}
          />
          <div
            className="absolute -top-1 -bottom-1 w-0.5 rounded bg-foreground/60"
            style={{ left: `${zeroPct}%` }}
            aria-hidden
          />
          {targetPct !== null && (
            <div
              className="absolute -top-1 -bottom-1 w-0.5 rounded bg-foreground/80"
              style={{ left: `${Math.min(targetPct, 100)}%` }}
              aria-hidden
            />
          )}
        </div>
        <div className="num flex justify-between text-[11px] text-muted-foreground">
          <span className="text-loss">{formatEur(margin)}</span>
          {target > 0 && <span>Cible {formatEur(target)}</span>}
          <span className={deltaTone}>{formatEur(delta, { sign: true })}</span>
        </div>
      </div>
    )
  }

  const maxScale = Math.max(margin, target, 1) * 1.12
  const fillPct = Math.min((margin / maxScale) * 100, 100)
  const targetPct = target > 0 ? Math.min((target / maxScale) * 100, 100) : null
  const fillClass = margin >= target ? 'bg-gain' : 'bg-warn'

  return (
    <div className="space-y-1.5 pt-1">
      <div className="relative h-2.5 rounded-full bg-secondary">
        <div className={cn('h-full rounded-full transition-[width] duration-500', fillClass)} style={{ width: `${fillPct}%` }} />
        {targetPct !== null && (
          <div
            className="absolute -top-1 -bottom-1 w-0.5 rounded bg-foreground/80"
            style={{ left: `${targetPct}%` }}
            aria-hidden
          />
        )}
      </div>
      <div className="num flex justify-between text-[11px] text-muted-foreground">
        <span>0 €</span>
        {target > 0 && <span>Cible {formatEur(target)}</span>}
        {target > 0 && <span className={deltaTone}>{formatEur(delta, { sign: true })}</span>}
      </div>
    </div>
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

function DrillChip({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:scale-[0.98]"
    >
      {children}
      <ChevronRight className="size-3 shrink-0" aria-hidden />
    </button>
  )
}

function MoreButton({ open, onClick, children }: { open: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onClick}
      className="flex min-h-9 w-full items-center justify-center gap-1.5 px-4 text-xs text-muted-foreground transition-colors hover:text-foreground"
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

/** Pilule de dérive par rapport à la moyenne des 3 mois précédents. */
function VersusPill({ actual, average }: { actual: number; average: number | undefined }) {
  if (!average || average <= 0) return null
  const ratio = (actual - average) / average
  if (Math.abs(ratio) < 0.15 || Math.abs(actual - average) < 1500) return null
  const up = ratio > 0
  const Icon = up ? ArrowUp : ArrowDown
  return (
    <span
      className={cn(
        'num inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
        up ? 'bg-loss/15 text-loss' : 'bg-gain/15 text-gain',
      )}
    >
      <Icon className="size-2.5" aria-hidden />
      <span>{Math.round(Math.abs(ratio) * 100)} %</span>
      <span className="sr-only">{up ? 'de plus' : 'de moins'} que la moyenne</span>
    </span>
  )
}

function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <section className={cn('space-y-3 rounded-xl border bg-card p-4 sm:p-5', className)}>{children}</section>
}

function SplitButton({
  label,
  value,
  target,
  color,
  timeMarkerPct,
  onClick,
}: {
  label: string
  value: number
  target: number
  color: string
  timeMarkerPct?: number
  onClick: () => void
}) {
  const ratio = target > 0 ? Math.max(value / target, 0) : 0
  const over = target > 0 && value > target
  return (
    <button
      type="button"
      onClick={onClick}
      className="space-y-1.5 rounded-lg border px-3 py-2 text-left transition-colors hover:bg-accent active:scale-[0.99]"
    >
      <span className="flex items-baseline justify-between gap-3 text-xs">
        <span className="flex items-center gap-1.5 font-medium">
          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
          {label}
        </span>
        <span>
          <Amount cents={value} className={cn('font-medium', over && 'text-loss')} />
          {target > 0 && <span className="num text-muted-foreground"> / {formatEur(target)}</span>}
        </span>
      </span>
      <span className="relative block h-2 rounded-full bg-secondary">
        <span
          className="block h-full rounded-full transition-[width] duration-500"
          style={{
            width: `${Math.min(ratio, 1) * 100}%`,
            backgroundColor: over ? 'var(--loss)' : color,
          }}
        />
        {timeMarkerPct !== undefined && (
          <span
            className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded bg-foreground/70"
            style={{ left: `${Math.min(Math.max(timeMarkerPct, 0), 100)}%` }}
            aria-hidden
          />
        )}
      </span>
    </button>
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
