import { ArrowLeftRight } from 'lucide-react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { ACCOUNTS, KIND_LABEL } from '@/domain/accounts'
import { FALLBACK, resolveCategory } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { openTransaction } from '@/store/transactionSheet'
import { BudgetteMark } from '@/components/BudgetteMark'

/**
 * Ligne d'opération, en lecture seule : un appui ouvre son détail, où l'on reclasse.
 * `showDate` affiche la date quand la liste n'est pas groupée par jour.
 */
export function TransactionRow({ t, showDate }: { t: Transaction; showDate?: boolean }) {
  const internal = t.flow === 'internal'
  const exceptional = useLedger((s) => s.exceptionalIds.includes(t.id))
  const settings = useSettings()
  const resolution = resolveCategory(t, settings)
  const category = settings.categories.find((c) => c.id === resolution?.categoryId)
  const line = settings.lines.find((l) => l.id === resolution?.lineId)
  const fromAi = useAi((s) => s.acceptedIds.includes(t.id)) && resolution?.source === 'manual'
  const unclassified = resolution?.categoryId === FALLBACK && !resolution.lineId

  return (
    <li>
      <button
        type="button"
        onClick={() => openTransaction(t.id)}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-accent active:bg-accent"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary" aria-hidden>
          {internal ? (
            <ArrowLeftRight className="size-3.5 text-muted-foreground" />
          ) : (
            <CategoryIcon category={resolution ? category : undefined} />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-sm', internal && 'text-muted-foreground')}>{t.label}</span>
          <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
            {showDate && (
              <>
                <span className="num">{t.date.slice(8, 10)}/{t.date.slice(5, 7)}</span>
                <span aria-hidden>·</span>
              </>
            )}
            {internal ? (
              <span>Virement interne</span>
            ) : resolution ? (
              <span className={cn('truncate', !unclassified && 'text-foreground/80')}>
                {line?.name ?? category?.name}
              </span>
            ) : (
              <span>{KIND_LABEL[t.kind]}</span>
            )}
            {fromAi && <BudgetteMark className="size-3 shrink-0 text-ai" aria-label="Classée par Gemini" />}
            <span aria-hidden>·</span>
            <span className="shrink-0">{ACCOUNTS[t.account].short}</span>
            {exceptional && (
              <>
                <span aria-hidden>·</span>
                <span className="shrink-0 text-warn">Exceptionnelle</span>
              </>
            )}
            {t.flow === 'self' && !exceptional && (
              <>
                <span aria-hidden>·</span>
                <span className="shrink-0 text-warn">À mon nom</span>
              </>
            )}
          </span>
        </span>
        <Amount cents={t.amount} tone={internal ? 'muted' : 'auto'} sign className="text-sm" />
      </button>
    </li>
  )
}
