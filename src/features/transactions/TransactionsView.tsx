import { ArrowLeftRight, Flag, Landmark, Search, Tag } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Picker } from '@/components/Picker'
import { TransactionRow } from '@/components/TransactionRow'
import { ACCOUNTS } from '@/domain/accounts'
import { classificationCandidates } from '@/domain/ai/classify'
import { searchTransactions } from '@/domain/search'
import { resolveCategory } from '@/domain/settings'
import { Classifier } from '@/features/copilot/Classifier'
import type { AccountId, Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { BudgetteMark } from '@/components/BudgetteMark'

interface TransactionsViewProps {
  month: string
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

export function TransactionsView({
  month,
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
  const [onlyExceptional, setOnlyExceptional] = useState(false)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const reviewing = useAi((s) => s.suggestions.length > 0)
  const searching = query.trim() !== ''
  const unclassified = useMemo(
    () => new Set(classificationCandidates(transactions, month, settings, new Set()).map((t) => t.id)),
    [transactions, month, settings],
  )
  const classifying = toClassify && !searching

  // Une recherche porte sur tous les mois ; sans recherche, on reste sur le mois affiché.
  const scope = useMemo(
    () =>
      searching
        ? searchTransactions(transactions, settings, query)
        : transactions.filter((t) => t.budgetMonth === month),
    [transactions, settings, query, searching, month],
  )
  const accounts = useMemo(
    () => (Object.keys(ACCOUNTS) as AccountId[]).filter((a) => scope.some((t) => t.account === a)),
    [scope],
  )
  const days = useMemo(() => {
    const visible = scope
      .filter((t) => account === 'all' || t.account === account)
      .filter((t) => categoryId === 'all' || resolveCategory(t, settings)?.categoryId === categoryId)
      .filter((t) => !hideInternal || t.flow !== 'internal')
      .filter((t) => !classifying || unclassified.has(t.id))
      .filter((t) => !onlyExceptional || exceptionalIds.includes(t.id))
      .sort((a, b) => b.date.localeCompare(a.date) || a.amount - b.amount)
    const groups = new Map<string, Transaction[]>()
    for (const t of visible) groups.set(t.date, [...(groups.get(t.date) ?? []), t])
    return [...groups]
  }, [scope, account, categoryId, hideInternal, classifying, unclassified, onlyExceptional, exceptionalIds, settings])

  const count = days.reduce((n, [, list]) => n + list.length, 0)
  const visible = days.flatMap(([, list]) => list)
  const out = visible.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0)
  const into = visible.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0)
  const hasExceptional = scope.some((t) => exceptionalIds.includes(t.id))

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
          <Chip active={toClassify} onClick={() => onToClassify(!toClassify)}>
            <BudgetteMark className="size-3 text-ai" aria-hidden />À classer ·{' '}
            <span className="num">{unclassified.size}</span>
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
            ...accounts.map((a) => ({ value: a, label: ACCOUNTS[a].name, icon: accountIcon })),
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
        {hasExceptional && (
          <Chip active={onlyExceptional} onClick={() => setOnlyExceptional((v) => !v)}>
            <Flag className="size-3 text-warn" aria-hidden />
            Exceptionnelles
          </Chip>
        )}
        <Chip active={!hideInternal} onClick={() => setHideInternal((v) => !v)}>
          <ArrowLeftRight className="size-3" aria-hidden />
          Virements internes
        </Chip>
      </div>

      {(classifying || reviewing) && <Classifier month={month} available={geminiAvailable} autoRun={autoClassify} />}

      {/* Pendant une revue, la liste ferait doublon : la revue montre déjà chaque opération. */}
      {!reviewing && (
        <>
          <p className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
            <span>
              <span className="num">{count}</span> opération{count > 1 ? 's' : ''}
              {searching ? ', tous mois confondus' : ''}
            </span>
            {out < 0 && (
              <span>
                · <Amount cents={out} className="text-foreground" /> sortis
              </span>
            )}
            {into > 0 && (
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

          {days.map(([date, list]) => (
            <section key={date}>
              <h3 className="sticky top-[calc(3.5rem+var(--safe-top))] z-10 flex items-baseline justify-between gap-3 bg-background/90 py-2 pr-4 text-xs font-medium text-muted-foreground backdrop-blur md:top-0">
                {formatDay(date, searching)}
                <Amount cents={list.reduce((sum, t) => sum + t.amount, 0)} sign />
              </h3>
              <ul className="divide-y rounded-xl border bg-card">
                {list.map((t) => (
                  <TransactionRow key={t.id} t={t} />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  )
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
