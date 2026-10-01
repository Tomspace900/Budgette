import { ArrowLeftRight, Flag, Plus, Sparkles } from 'lucide-react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { ACCOUNTS } from '@/domain/accounts'
import { FALLBACK, resolveCategory } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { restoreSettings, snapshotSettings, useSettings } from '@/store/settings'
import { toastUndo } from '@/store/toast'

const KIND_LABEL: Record<Transaction['kind'], string> = {
  card: 'Carte',
  directDebit: 'Prélèvement',
  transfer: 'Virement',
  withdrawal: 'Retrait',
  trade: 'Ordre',
  interest: 'Intérêts',
  other: 'Autre',
}

/** Ligne d'opération ; `showDate` l'affiche quand la liste n'est pas groupée par jour. */
export function TransactionRow({ t, showDate }: { t: Transaction; showDate?: boolean }) {
  const internal = t.flow === 'internal'
  const exceptional = useLedger((s) => s.exceptionalIds.includes(t.id))
  const toggleExceptional = useLedger((s) => s.toggleExceptional)
  // Seules les opérations réelles du compte courant pèsent sur la marge.
  const canFlag = t.account === 'bourso' && !internal
  const settings = useSettings()
  const resolution = resolveCategory(t, settings)
  const AUTO = '__auto'
  const fromAi = useAi((s) => s.acceptedIds.includes(t.id)) && resolution?.source === 'manual'
  return (
    <li className="flex items-center gap-3 py-2 pr-2 pl-4">
      <div className="min-w-0 flex-1">
        <p className={cn('truncate text-sm', internal && 'text-muted-foreground')}>{t.label}</p>
        <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
          {showDate && (
            <>
              <span className="num">{t.date.slice(8, 10)}/{t.date.slice(5, 7)}</span>
              <span aria-hidden>·</span>
            </>
          )}
          <span>{ACCOUNTS[t.account].short}</span>
          <span aria-hidden>·</span>
          <span>{KIND_LABEL[t.kind]}</span>
          {internal && (
            <>
              <span aria-hidden>·</span>
              <ArrowLeftRight className="size-3" aria-hidden />
              <span>Interne</span>
            </>
          )}
          {exceptional && (
            <>
              <span aria-hidden>·</span>
              <span className="text-warn">Exceptionnelle</span>
            </>
          )}
          {t.flow === 'self' && !exceptional && (
            <>
              <span aria-hidden>·</span>
              <span className="text-warn">À mon nom, non rapproché</span>
            </>
          )}
        </p>
        {resolution && (
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {/* Icône et sélecteur restent sur la même ligne, même quand le reste passe dessous. */}
            <span className="flex min-w-0 items-center gap-1.5">
              <CategoryIcon category={settings.categories.find((c) => c.id === resolution.categoryId)} />
              <select
                aria-label={`Catégorie de ${t.label}`}
                value={resolution.lineId ?? resolution.categoryId}
                onChange={(e) => settings.assign(t.id, e.target.value === AUTO ? null : e.target.value)}
                className={cn(
                  'h-6 max-w-44 cursor-pointer truncate rounded-md border bg-transparent px-1.5 text-xs transition-colors hover:bg-accent',
                  resolution.categoryId === FALLBACK && !resolution.lineId
                    ? 'text-muted-foreground'
                    : 'text-foreground',
                )}
              >
                <optgroup label="Catégories">
                  {settings.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
                {t.account === 'bourso' && (
                  <optgroup label="Dépenses prévues">
                    {settings.lines.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {resolution.source === 'manual' && <option value={AUTO}>Revenir aux règles</option>}
              </select>
            </span>
            {fromAi && <Sparkles className="size-3 shrink-0 text-ai" aria-label="Classée par Gemini" />}
            {resolution.source === 'manual' && (
              <button
                type="button"
                onClick={() => {
                  const snapshot = snapshotSettings()
                  settings.addRule({
                    contains: t.label,
                    ...(resolution.lineId
                      ? { lineId: resolution.lineId }
                      : { categoryId: resolution.categoryId }),
                  })
                  settings.assign(t.id, null)
                  toastUndo(`Règle créée pour « ${t.label} »`, () => restoreSettings(snapshot))
                }}
                className="flex h-6 min-w-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Plus className="size-3 shrink-0" aria-hidden />
                <span className="truncate">Toujours pour « {t.label} »</span>
              </button>
            )}
          </div>
        )}
      </div>
      <Amount cents={t.amount} tone={internal ? 'muted' : 'auto'} sign className="text-sm" />
      {canFlag ? (
        <button
          type="button"
          aria-pressed={exceptional}
          aria-label="Dépense exceptionnelle, hors budget courant"
          title="Dépense exceptionnelle, hors budget courant"
          onClick={() => toggleExceptional(t.id)}
          className={cn(
            'grid size-8 shrink-0 place-items-center rounded-lg transition-colors hover:bg-accent active:scale-95',
            exceptional ? 'text-warn' : 'text-muted-foreground/40 hover:text-foreground',
          )}
        >
          <Flag className="size-3.5" aria-hidden />
        </button>
      ) : (
        <span className="size-8 shrink-0" aria-hidden />
      )}
    </li>
  )
}
