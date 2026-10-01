import { Search, Sparkles, Tag } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryPicker } from '@/components/CategoryPicker'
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

interface TransactionsViewProps {
  month: string
  /** Recherche en cours ; elle est tenue par l'application pour que la palette puisse la remplir. */
  query: string
  onQuery: (query: string) => void
  /** Gemini est configuré : le classement automatique est proposé. */
  geminiAvailable: boolean
}

export function TransactionsView({ month, query, onQuery, geminiAvailable }: TransactionsViewProps) {
  const transactions = useLedger((s) => s.transactions)
  const settings = useSettings()
  const [account, setAccount] = useState<AccountId | 'all'>('all')
  const [categoryId, setCategoryId] = useState('all')
  // Les virements entre ses propres comptes ne sont ni des dépenses ni des revenus : masqués d'office.
  const [hideInternal, setHideInternal] = useState(true)
  const [toClassify, setToClassify] = useState(false)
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
      .sort((a, b) => b.date.localeCompare(a.date) || a.amount - b.amount)
    const groups = new Map<string, Transaction[]>()
    for (const t of visible) groups.set(t.date, [...(groups.get(t.date) ?? []), t])
    return [...groups]
  }, [scope, account, categoryId, hideInternal, classifying, unclassified, settings])

  const count = days.reduce((n, [, list]) => n + list.length, 0)
  const total = days.reduce((sum, [, list]) => sum + list.reduce((s, t) => s + t.amount, 0), 0)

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

      <div className="flex flex-wrap items-center gap-2">
        <Chip active={account === 'all'} onClick={() => setAccount('all')}>
          Tous
        </Chip>
        {accounts.map((a) => (
          <Chip key={a} active={account === a} onClick={() => setAccount(a)}>
            {ACCOUNTS[a].name}
          </Chip>
        ))}
        <CategoryPicker
          label="Filtrer par catégorie"
          size="chip"
          value={categoryId}
          onChange={setCategoryId}
          muted={categoryId === 'all'}
          className={cn('max-w-56', categoryId !== 'all' && 'border-foreground/20 bg-secondary')}
          before={[
            {
              value: 'all',
              label: 'Toutes les catégories',
              icon: <Tag className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
            },
          ]}
        />
        {!searching && unclassified.size > 0 && (
          <Chip active={toClassify} onClick={() => setToClassify((v) => !v)}>
            <Sparkles className="mr-1 inline size-3 text-ai" aria-hidden />À classer ·{' '}
            <span className="num">{unclassified.size}</span>
          </Chip>
        )}
        <Chip active={!hideInternal} onClick={() => setHideInternal((v) => !v)} className="sm:ml-auto">
          Afficher les virements internes
        </Chip>
      </div>

      {(classifying || reviewing) && <Classifier month={month} available={geminiAvailable} />}

      <p className="text-xs text-muted-foreground">
        <span className="num">{count}</span> opération{count > 1 ? 's' : ''}
        {searching ? ', tous mois confondus' : ''}
        {(searching || categoryId !== 'all') && count > 0 && (
          <>
            {' · total '}
            <Amount cents={total} sign className="text-foreground" />
          </>
        )}
      </p>

      {count === 0 && (
        <p className="rounded-xl border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
          {searching ? `Aucune opération ne correspond à « ${query.trim()} ».` : 'Aucune opération pour ces filtres.'}
        </p>
      )}

      {days.map(([date, list]) => (
        <section key={date}>
          <h3 className="sticky top-[calc(3.5rem+var(--safe-top))] z-10 bg-background/90 py-2 text-xs font-medium text-muted-foreground backdrop-blur md:top-0">
            {formatDay(date, searching)}
          </h3>
          <ul className="divide-y rounded-xl border bg-card">
            {list.map((t) => (
              <TransactionRow key={t.id} t={t} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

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
        'h-8 rounded-full border px-3 text-xs transition-colors active:scale-[0.97]',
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
