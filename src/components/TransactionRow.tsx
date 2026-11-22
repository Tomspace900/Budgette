import { CalendarClock, CalendarRange } from 'lucide-react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { accountOf } from '@/domain/accounts'
import { bankDotClass } from '@/domain/banks'
import { FALLBACK, plannedPoste, resolveCategory } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { openTransaction } from '@/store/transactionSheet'
import { shownLabel } from '@/domain/labels'

/**
 * Ligne d'opération, en lecture seule : un appui ouvre son détail, où l'on reclasse.
 * `showDate` affiche la date quand la liste n'est pas groupée par jour.
 */
export function TransactionRow({ t, showDate }: { t: Transaction; showDate?: boolean }) {
  const internal = t.flow === 'internal'
  const exceptional = useLedger((s) => s.exceptionalIds.includes(t.id))
  const settings = useSettings()
  const resolution = resolveCategory(t, settings)
  const category = settings.categories.find((c) => c.id === resolution.categoryId)
  const planned = plannedPoste(resolution.plannedId, settings)
  const unclassified = resolution.categoryId === FALLBACK
  const smoothMonths = settings.smoothing[t.id]
  const account = accountOf(t.account, settings.accounts)

  return (
    <li>
      <button
        type="button"
        onClick={() => openTransaction(t.id)}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-accent active:bg-accent"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary" aria-hidden>
          <CategoryIcon category={category} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-sm', internal && 'text-muted-foreground')}>{shownLabel(t)}
            {t.description && <span className="text-muted-foreground"> · {t.description}</span>}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
            {showDate && (
              <>
                <span className="num">{t.date.slice(8, 10)}/{t.date.slice(5, 7)}</span>
                <span aria-hidden>·</span>
              </>
            )}
            {/* Catégorie, dépense prévue, puis la place dans le budget ; le compte est le point. */}
            <span className={cn('truncate', !unclassified && !internal && 'text-foreground/80')}>
              {category?.name}
            </span>
            {planned && (
              <>
                <span aria-hidden>·</span>
                <span className="flex min-w-0 items-center gap-1">
                  <CalendarClock className="size-3 shrink-0" aria-label="Dépense prévue" />
                  <span className="truncate">{planned.name}</span>
                </span>
              </>
            )}
            {exceptional && (
              <>
                <span aria-hidden>·</span>
                <span className="shrink-0 text-warn">Exceptionnelle</span>
              </>
            )}
            {!exceptional && (t.share || smoothMonths !== undefined) && (
              <>
                <span aria-hidden>·</span>
                {/* Dans le budget d'un mois, la part de ce mois : « 3/12 ». */}
                {t.share ? (
                  <span
                    className="flex shrink-0 items-center gap-1 text-warn"
                    aria-label={`Part ${t.share.index} sur ${t.share.count}`}
                  >
                    <CalendarRange className="size-3 shrink-0" aria-hidden />
                    <span className="num">
                      {t.share.index}/{t.share.count}
                    </span>
                  </span>
                ) : (
                  <span className="flex shrink-0 items-center gap-1 text-warn" aria-label={`Lissée sur ${smoothMonths} mois`}>
                    <CalendarRange className="size-3 shrink-0" aria-hidden />
                    <span className="num">{smoothMonths}</span> mois
                  </span>
                )}
              </>
            )}
          </span>
        </span>
        <Amount cents={t.amount} tone={internal ? 'muted' : 'auto'} sign className="text-sm" />
        {/* Un point discret dit la banque : couleur de son adaptateur ou teinte déterministe. */}
        <span
          className={cn('size-1.5 shrink-0 rounded-full', bankDotClass(account.bank))}
          title={account.name}
          role="img"
          aria-label={account.name}
        />
      </button>
    </li>
  )
}
