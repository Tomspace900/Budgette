import { ArrowLeftRight, Flag, Landmark, PenLine, Search, Sparkles, Tag } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Picker } from '@/components/Picker'
import { TransactionRow } from '@/components/TransactionRow'
import { knownAccounts } from '@/domain/accounts'
import { classificationCandidates } from '@/domain/ai/classify'
import { namingCandidates } from '@/domain/ai/naming'
import { formatMonth } from '@/domain/budgetMonth'
import { searchTransactions } from '@/domain/search'
import { resolveCategory } from '@/domain/settings'
import { Classifier } from '@/features/copilot/Classifier'
import { Namer } from '@/features/copilot/Namer'
import type { AccountId, Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'

/** L'historique s'affiche par tranches : 30 jours de plus à l'approche du bas de la liste. */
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
 * Les filtres et la recherche portent sur tout l'historique.
 */
export function TransactionsView({
  query,
  onQuery,
  geminiAvailable,
  toClassify,
  onToClassify,
  autoClassify,
}: TransactionsViewProps) {
  const transactions = useLedger((s) => s.transactions)
  const settings = useSettings()
  const [account, setAccount] = useState<AccountId | 'all'>('all')
  const [categoryId, setCategoryId] = useState('all')
  // Les virements entre ses propres comptes ne sont ni des dépenses ni des revenus : masqués d'office.
  const [hideInternal, setHideInternal] = useState(true)
  // Hors budget du mois : les exceptionnelles et les dépenses lissées.
  const [onlyOutside, setOnlyOutside] = useState(false)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const isOutside = useMemo(() => {
    const ids = new Set([...exceptionalIds, ...Object.keys(settings.smoothing)])
    return (t: Transaction) => ids.has(t.id)
  }, [exceptionalIds, settings.smoothing])
  const reviewing = useAi((s) => s.suggestions.length > 0)
  const searching = query.trim() !== ''
  const unclassified = useMemo(
    () => new Set(classificationCandidates(transactions, undefined, settings).map((t) => t.id)),
    [transactions, settings],
  )
  const classifying = toClassify && !searching
  // Plus rien à classer (revue validée) : le filtre, dont la pastille disparaît, se lève aussi.
  useEffect(() => {
    if (toClassify && !reviewing && unclassified.size === 0) onToClassify(false)
  }, [toClassify, reviewing, unclassified, onToClassify])
  // « À nommer » : les opérations classées sans libellé choisi ni description. Exclusif d'« À classer ».
  const [toName, setToName] = useState(false)
  const unnamed = useMemo(
    () => new Set(namingCandidates(transactions, undefined, settings).map((t) => t.id)),
    [transactions, settings],
  )
  const naming = toName && !searching && !classifying && unnamed.size > 0

  const scope = useMemo(
    () => (searching ? searchTransactions(transactions, settings, query) : transactions),
    [transactions, settings, query, searching],
  )
  const accounts = useMemo(
    () => knownAccounts(settings.accounts, transactions).filter((a) => scope.some((t) => t.account === a.id)),
    [settings.accounts, transactions, scope],
  )
  const days = useMemo(() => {
    const visible = scope
      .filter((t) => account === 'all' || t.account === account)
      .filter((t) => categoryId === 'all' || resolveCategory(t, settings).categoryId === categoryId)
      .filter((t) => !hideInternal || t.flow !== 'internal')
      .filter((t) => !classifying || unclassified.has(t.id))
      .filter((t) => !naming || unnamed.has(t.id))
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
  }, [scope, account, categoryId, hideInternal, classifying, unclassified, naming, unnamed, onlyOutside, isOutside, settings])

  const visible = useMemo(() => days.flatMap((d) => d.list), [days])
  const count = visible.length
  const out = visible.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0)
  const into = visible.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0)
  const hasOutside = scope.some(isOutside)
  // Sur tout l'historique, la somme n'apprend rien ; sur une recherche ou un filtre, si.
  const narrowed = searching || account !== 'all' || categoryId !== 'all' || onlyOutside || classifying || naming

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

  // Affichage progressif : les jours jusqu'à `WINDOW_DAYS` × `pages` avant la plus récente.
  // Une autre recherche ou un autre filtre repart de la première tranche.
  const filterKey = [query, account, categoryId, hideInternal, classifying, naming, onlyOutside].join('|')
  const [paging, setPaging] = useState({ key: filterKey, pages: 1 })
  const pages = paging.key === filterKey ? paging.pages : 1
  const newest = days.reduce((max, d) => (d.date > max ? d.date : max), '')
  const cutoff = newest && shiftDays(newest, -WINDOW_DAYS * pages)
  const shownCount = days.findIndex((d) => d.date < cutoff)
  const shown = shownCount === -1 ? days : days.slice(0, shownCount)
  const hasMore = shown.length < days.length
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!hasMore || !sentinel.current) return
    // Recréé à chaque tranche : s'il reste visible (tranche courte), il en demande une autre.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setPaging({ key: filterKey, pages: pages + 1 })
      },
      { rootMargin: '800px 0px' },
    )
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [hasMore, pages, filterKey])

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          aria-label="Rechercher une opération"
          placeholder="Rechercher par libellé, montant ou catégorie…"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          className="h-10 w-full rounded-xl border bg-card pr-3 pl-9 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 hover:border-ring focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40"
        />
      </div>

      {/* Une seule rangée de filtres, qui défile sur téléphone plutôt que de s'empiler. */}
      <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
        {/* Tâche de l'IA en premier, quand il reste de quoi classer. */}
        {!searching && unclassified.size > 0 && (
          <Chip
            active={toClassify}
            onClick={() => {
              onToClassify(!toClassify)
              setToName(false)
            }}
          >
            <Sparkles className="size-3 text-ai" aria-hidden />À classer ·{' '}
            <span className="num">{unclassified.size}</span>
          </Chip>
        )}
        {!searching && unnamed.size > 0 && (
          <Chip
            active={naming}
            onClick={() => {
              setToName(!naming)
              onToClassify(false)
            }}
          >
            <PenLine className="size-3 text-ai" aria-hidden />À nommer ·{' '}
            <span className="num">{unnamed.size}</span>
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
            ...accounts.map((a) => ({ value: a.id, label: a.name, icon: accountIcon })),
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
      {naming && !reviewing && <Namer available={geminiAvailable} />}

      {/* Pendant une revue, la liste ferait doublon : la revue montre déjà chaque opération. */}
      {!reviewing && (
        <>
          <p className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
            <span>
              <span className="num">{count}</span> opération{count > 1 ? 's' : ''}
              {searching ? ', tous mois confondus' : ''}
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

          {count === 0 && (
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
              Chargement des jours précédents…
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
