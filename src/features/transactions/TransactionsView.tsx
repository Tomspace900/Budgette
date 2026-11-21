import { ArrowLeftRight, Flag, Landmark, Search, Sparkles, Tag } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AccountIcon } from '@/components/AccountIcon'
import { Amount } from '@/components/Amount'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Picker } from '@/components/Picker'
import { TransactionRow } from '@/components/TransactionRow'
import { useSearchTransactions, useTransactionsPage, useUnclassified } from '@/data/ledger'
import { formatMonth } from '@/domain/budgetMonth'
import { parseQuery } from '@/domain/search'
import { resolveCategory } from '@/domain/settings'
import { Classifier } from '@/features/copilot/Classifier'
import type { AccountId, Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'

/** L'historique paginé charge 2 mois supplémentaires à l'approche du bas de la liste. */
const MONTHS_PER_PAGE = 2
/** Sur une recherche ou un filtre global, affichage par tranches de 30 jours. */
const WINDOW_DAYS = 30

interface TransactionsViewProps {
  /** Recherche en cours ; elle est tenue par l'application pour que la palette puisse la remplir. */
  query: string
  onQuery: (query: string) => void
  /** Gemini est configuré : le classement automatique est proposé. */
  geminiAvailable: boolean
  /** Filtre « À classer », tenu par l'application pour que l'Aperçu puisse l'activer. */
  toClassify: boolean
  onToClassify: (on: boolean) => void
  /** Analyse Gemini demandée après un import, sur ces mois. */
  autoClassify?: { id: number; months: string[] } | null
}

/**
 * Toutes les opérations, de la plus récente à la plus ancienne, groupées par mois puis par jour.
 * Les filtres et la recherche portent sur tout l'historique ; le flux chronologique est paginé par mois.
 */
export function TransactionsView({
  query,
  onQuery,
  geminiAvailable,
  toClassify,
  onToClassify,
  autoClassify,
}: TransactionsViewProps) {
  const monthSummaries = useLedger((s) => s.monthSummaries)
  const accountStats = useLedger((s) => s.accountStats)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const settings = useSettings()
  const [account, setAccount] = useState<AccountId | 'all'>('all')
  const [categoryId, setCategoryId] = useState('all')
  // Les virements entre ses propres comptes ne sont ni des dépenses ni des revenus : masqués d'office.
  const [hideInternal, setHideInternal] = useState(true)
  // Hors budget du mois : les exceptionnelles et les dépenses lissées.
  const [onlyOutside, setOnlyOutside] = useState(false)
  const reviewing = useAi((s) => s.suggestions.length > 0)
  const searching = query.trim() !== ''
  const searchingPeriod = useMemo(() => parseQuery(query).periods.length > 0, [query])
  const unclassifiedCount = useMemo(
    () => monthSummaries.reduce((sum, s) => sum + s.unclassifiedCount, 0),
    [monthSummaries],
  )
  const classifying = toClassify && !searching
  const serverFiltering = !classifying && (searching || categoryId !== 'all' || onlyOutside)
  const pagingMode = !classifying && !serverFiltering

  // Plus rien à classer (revue validée) : le filtre, dont la pastille disparaît, se lève aussi.
  useEffect(() => {
    if (toClassify && !reviewing && unclassifiedCount === 0) onToClassify(false)
  }, [toClassify, reviewing, unclassifiedCount, onToClassify])

  // Mois du plus récent au plus ancien pour la pagination chronologique.
  const allMonths = useMemo(() => [...monthSummaries].map((s) => s.month).reverse(), [monthSummaries])
  const filterKey = [query, account, categoryId, hideInternal, classifying, onlyOutside].join('|')
  const [paging, setPaging] = useState({ key: filterKey, pages: 1 })
  const pages = paging.key === filterKey ? paging.pages : 1

  const loadedMonths = useMemo(() => allMonths.slice(0, pages * MONTHS_PER_PAGE), [allMonths, pages])
  const accountArg = account === 'all' ? undefined : account
  const categoryArg = categoryId === 'all' ? undefined : categoryId

  const pageQuery = useTransactionsPage({
    months: loadedMonths,
    account: accountArg,
    hideInternal,
    enabled: pagingMode,
  })
  const searchQuery = useSearchTransactions({
    query,
    account: accountArg,
    categoryId: categoryArg,
    hideInternal,
    onlyOutside,
    enabled: serverFiltering,
  })
  const unclassifiedQuery = useUnclassified(undefined, classifying)

  const scope = classifying
    ? unclassifiedQuery.transactions
    : serverFiltering
      ? searchQuery.transactions
      : pageQuery.transactions
  const loading = classifying
    ? unclassifiedQuery.loading
    : serverFiltering
      ? searchQuery.loading
      : pageQuery.loading

  const accounts = useMemo(
    () => (settings.accounts ?? []).filter((a) => a.id in accountStats),
    [settings.accounts, accountStats],
  )

  const isOutside = useMemo(() => {
    const ids = new Set([...exceptionalIds, ...Object.keys(settings.smoothing)])
    return (t: Transaction) => ids.has(t.id)
  }, [exceptionalIds, settings.smoothing])

  const days = useMemo(() => {
    const visible = scope
      .filter((t) => account === 'all' || t.account === account)
      .filter((t) => categoryId === 'all' || resolveCategory(t, settings).categoryId === categoryId)
      .filter((t) => !hideInternal || t.flow !== 'internal')
      .filter((t) => !onlyOutside || isOutside(t))
      // Par mois budgétaire d'abord : le salaire de fin de mois ouvre le mois qu'il finance,
      // comme dans l'Aperçu, et les totaux de chaque mois sont les mêmes.
      .sort((a, b) => b.budgetMonth.localeCompare(a.budgetMonth) || b.date.localeCompare(a.date) || a.amount - b.amount)
    const groups = new Map<string, Day>()
    for (const t of visible) {
      const key = `${t.budgetMonth}|${t.date}`
      const day = groups.get(key) ?? { month: t.budgetMonth, date: t.date, list: [] }
      day.list.push(t)
      groups.set(key, day)
    }
    return [...groups.values()]
  }, [scope, account, categoryId, hideInternal, onlyOutside, isOutside, settings])

  const visible = useMemo(() => days.flatMap((d) => d.list), [days])
  const totalTxCount = useMemo(() => monthSummaries.reduce((sum, s) => sum + s.txCount, 0), [monthSummaries])
  const narrowed = searching || account !== 'all' || categoryId !== 'all' || onlyOutside || classifying
  const count = pagingMode && !narrowed && hideInternal === false ? totalTxCount : visible.length
  const out = visible.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0)
  const into = visible.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0)
  const hasOutside =
    onlyOutside ||
    monthSummaries.some((s) => s.exceptionalTotal !== 0) ||
    Object.keys(settings.smoothing).length > 0 ||
    scope.some(isOutside)

  // Totaux de chaque mois, sur toutes ses opérations visibles et pas seulement celles affichées.
  const monthTotals = useMemo(() => {
    const totals = new Map<string, { out: number; into: number }>()
    for (const t of visible) {
      const total = totals.get(t.budgetMonth) ?? { out: 0, into: 0 }
      if (t.amount < 0) total.out += t.amount
      else total.into += t.amount
      totals.set(t.budgetMonth, total)
    }
    return totals
  }, [visible])

  // En mode paginé par mois, tous les jours chargés sont affichés ; en mode recherche, tranches de 30 jours.
  const newest = days.reduce((max, d) => (d.date > max ? d.date : max), '')
  const cutoff = !pagingMode && newest ? shiftDays(newest, -WINDOW_DAYS * pages) : ''
  const shownCount = !pagingMode && cutoff ? days.findIndex((d) => d.date < cutoff) : -1
  const shown = shownCount === -1 ? days : days.slice(0, shownCount)
  const hasMore = pagingMode ? loadedMonths.length < allMonths.length : shown.length < days.length
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!hasMore || loading || !sentinel.current) return
    // Recréé à chaque tranche : s'il reste visible (tranche courte), il en demande une autre.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setPaging({ key: filterKey, pages: pages + 1 })
      },
      { rootMargin: '800px 0px' },
    )
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [hasMore, loading, pages, filterKey])

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          aria-label="Rechercher une opération"
          placeholder="Rechercher par libellé, montant, mois ou catégorie…"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          className="h-10 w-full rounded-xl border bg-card pr-3 pl-9 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 hover:border-ring focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40"
        />
      </div>

      {/* Une seule rangée de filtres, qui défile sur téléphone plutôt que de s'empiler. */}
      <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
        {/* Tâche de l'IA en premier, quand il reste de quoi classer. */}
        {!searching && unclassifiedCount > 0 && (
          <Chip active={toClassify} onClick={() => onToClassify(!toClassify)}>
            <Sparkles className="size-3 text-ai" aria-hidden />À classer ·{' '}
            <span className="num">{unclassifiedCount}</span>
          </Chip>
        )}
        <Picker
          label="Filtrer par compte"
          size="chip"
          value={account}
          onChange={(v) => setAccount(v as AccountId | 'all')}
          muted={account === 'all'}
          className={cn('flex-none', account !== 'all' && 'border-foreground/20 bg-secondary')}
          options={[
            { value: 'all', label: 'Tous les comptes', icon: accountIcon },
            ...accounts.map((a) => ({ value: a.id, label: a.name, icon: <AccountIcon account={a} /> })),
          ]}
        />
        <CategoryPicker
          label="Filtrer par catégorie"
          size="chip"
          value={categoryId}
          onChange={setCategoryId}
          muted={categoryId === 'all'}
          className={cn('max-w-56 flex-none', categoryId !== 'all' && 'border-foreground/20 bg-secondary')}
          before={[
            {
              value: 'all',
              label: 'Toutes les catégories',
              icon: <Tag className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
            },
          ]}
        />
        {hasOutside && (
          <Chip active={onlyOutside} onClick={() => setOnlyOutside((v) => !v)}>
            <Flag className="size-3 text-warn" aria-hidden />
            Hors budget
          </Chip>
        )}
        <Chip active={!hideInternal} onClick={() => setHideInternal((v) => !v)}>
          <ArrowLeftRight className="size-3" aria-hidden />
          Virements internes
        </Chip>
      </div>

      {(classifying || reviewing) && <Classifier available={geminiAvailable} autoRun={autoClassify} />}

      {/* Pendant une revue, la liste ferait doublon : la revue montre déjà chaque opération. */}
      {!reviewing && (
        <>
          <p className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
            <span>
              <span className="num">{count}</span> opération{count > 1 ? 's' : ''}
              {searching && !searchingPeriod ? ', tous mois confondus' : ''}
            </span>
            {narrowed && out < 0 && (
              <span>
                · <Amount cents={out} className="text-foreground" /> sortis
              </span>
            )}
            {narrowed && into > 0 && (
              <span>
                · <Amount cents={into} sign tone="auto" /> entrés
              </span>
            )}
          </p>

          {!loading && count === 0 && (
            <p className="rounded-xl border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
              {searching ? `Aucune opération ne correspond à « ${query.trim()} ».` : 'Aucune opération pour ces filtres.'}
            </p>
          )}

          {shown.map(({ month, date, list }, i) => (
            <section key={`${month}|${date}`}>
              {/* Chaque mois s'ouvre sur son nom et ses totaux. */}
              {shown[i - 1]?.month !== month && (
                <div className={cn('flex items-baseline justify-between gap-3 pb-1', i > 0 && 'pt-4')}>
                  <h2 className="text-sm font-semibold tracking-tight">{formatMonth(month)}</h2>
                  <p className="flex gap-2 text-xs text-muted-foreground">
                    {(monthTotals.get(month)?.out ?? 0) < 0 && <Amount cents={monthTotals.get(month)!.out} />}
                    {(monthTotals.get(month)?.into ?? 0) > 0 && (
                      <Amount cents={monthTotals.get(month)!.into} sign tone="auto" />
                    )}
                  </p>
                </div>
              )}
              <h3 className="sticky top-[calc(3.5rem+var(--safe-top))] z-10 flex items-baseline justify-between gap-3 bg-background/90 py-2 pr-4 text-xs font-medium text-muted-foreground backdrop-blur md:top-0">
                {formatDay(date, false)}
                <Amount cents={list.reduce((sum, t) => sum + t.amount, 0)} sign />
              </h3>
              <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                {list.map((t) => (
                  <TransactionRow key={t.id} t={t} />
                ))}
              </ul>
            </section>
          ))}
          {hasMore && (
            <div ref={sentinel} className="py-6 text-center text-xs text-muted-foreground">
              Chargement des mois précédents…
            </div>
          )}
        </>
      )}
    </div>
  )
}

interface Day {
  month: string
  date: string
  list: Transaction[]
}

/** `date` (AAAA-MM-JJ) décalée de `delta` jours. */
function shiftDays(date: string, delta: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

const accountIcon = <Landmark className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />

function Chip({
  active,
  className,
  ...props
}: React.ComponentProps<'button'> & { active: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        'inline-flex h-8 flex-none items-center gap-1.5 rounded-full border px-3 text-xs whitespace-nowrap transition-colors active:scale-[0.97]',
        active
          ? 'border-foreground/20 bg-secondary text-foreground'
          : 'border-border text-muted-foreground hover:text-foreground',
        className,
      )}
      {...props}
    />
  )
}

function formatDay(date: string, withYear: boolean): string {
  const text = new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: withYear ? 'numeric' : undefined,
    timeZone: 'UTC',
  })
  return text.charAt(0).toUpperCase() + text.slice(1)
}
