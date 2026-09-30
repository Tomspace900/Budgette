import { useMemo, useState } from 'react'
import { TransactionRow } from '@/components/TransactionRow'
import { ACCOUNTS } from '@/domain/accounts'
import type { AccountId, Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'

export function TransactionsView({ month }: { month: string }) {
  const transactions = useLedger((s) => s.transactions)
  const [account, setAccount] = useState<AccountId | 'all'>('all')
  const [hideInternal, setHideInternal] = useState(false)

  const inMonth = useMemo(
    () => transactions.filter((t) => t.budgetMonth === month),
    [transactions, month],
  )
  const accounts = useMemo(
    () => (Object.keys(ACCOUNTS) as AccountId[]).filter((a) => inMonth.some((t) => t.account === a)),
    [inMonth],
  )
  const days = useMemo(() => {
    const visible = inMonth
      .filter((t) => account === 'all' || t.account === account)
      .filter((t) => !hideInternal || t.flow !== 'internal')
      .sort((a, b) => b.date.localeCompare(a.date) || a.amount - b.amount)
    const groups = new Map<string, Transaction[]>()
    for (const t of visible) groups.set(t.date, [...(groups.get(t.date) ?? []), t])
    return [...groups]
  }, [inMonth, account, hideInternal])

  const count = days.reduce((n, [, list]) => n + list.length, 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip active={account === 'all'} onClick={() => setAccount('all')}>
          Tous
        </Chip>
        {accounts.map((a) => (
          <Chip key={a} active={account === a} onClick={() => setAccount(a)}>
            {ACCOUNTS[a].name}
          </Chip>
        ))}
        <Chip active={hideInternal} onClick={() => setHideInternal((v) => !v)} className="sm:ml-auto">
          Masquer les flux internes
        </Chip>
      </div>

      <p className="text-xs text-muted-foreground">
        <span className="num">{count}</span> opération{count > 1 ? 's' : ''}
      </p>

      {days.map(([date, list]) => (
        <section key={date}>
          <h3 className="sticky top-14 z-10 bg-background/90 py-2 text-xs font-medium text-muted-foreground backdrop-blur md:top-0">
            {formatDay(date)}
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

function formatDay(date: string): string {
  const text = new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })
  return text.charAt(0).toUpperCase() + text.slice(1)
}
