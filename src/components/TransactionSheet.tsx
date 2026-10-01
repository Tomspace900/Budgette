import { RotateCcw, Search, Sparkles, Wand2 } from 'lucide-react'
import { Amount } from '@/components/Amount'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ACCOUNTS, KIND_LABEL } from '@/domain/accounts'
import { resolveCategory } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { useBackToClose } from '@/lib/useBackToClose'
import { useIsDesktop } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { restoreSettings, snapshotSettings, useSettings } from '@/store/settings'
import { toast, toastUndo } from '@/store/toast'
import { closeTransaction, useTransactionSheet } from '@/store/transactionSheet'

const AUTO = '__auto'

/**
 * Détail d'une opération : on y reclasse, on la marque exceptionnelle, on crée une règle.
 * Feuille basse sur téléphone, volet latéral sur ordinateur ; un seul exemplaire dans l'app.
 */
export function TransactionSheet({ onSearch }: { onSearch: (query: string) => void }) {
  const { id, open } = useTransactionSheet()
  const t = useLedger((s) => s.transactions.find((x) => x.id === id))
  const isDesktop = useIsDesktop()
  useBackToClose(open, closeTransaction)
  return (
    <Sheet open={open && !!t} onOpenChange={(next) => !next && closeTransaction()}>
      <SheetContent
        side={isDesktop ? 'right' : 'bottom'}
        className="gap-0 data-[side=bottom]:max-h-[85dvh] data-[side=bottom]:rounded-t-2xl data-[side=bottom]:pb-[env(safe-area-inset-bottom)] data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        {t && <Detail t={t} onSearch={onSearch} />}
      </SheetContent>
    </Sheet>
  )
}

function Detail({ t, onSearch }: { t: Transaction; onSearch: (query: string) => void }) {
  const settings = useSettings()
  const exceptional = useLedger((s) => s.exceptionalIds.includes(t.id))
  const toggleExceptional = useLedger((s) => s.toggleExceptional)
  const fromAi = useAi((s) => s.acceptedIds.includes(t.id))
  const resolution = resolveCategory(t, settings)
  const internal = t.flow === 'internal'
  // Seules les opérations réelles du compte courant pèsent sur la marge.
  const canFlag = t.account === 'bourso' && !internal

  const createRule = () => {
    const current = resolveCategory(t, useSettings.getState())
    if (!current) return
    const snapshot = snapshotSettings()
    useSettings.getState().addRule({
      contains: t.label,
      ...(current.lineId ? { lineId: current.lineId } : { categoryId: current.categoryId }),
    })
    // La règle prend le relais du classement manuel.
    useSettings.getState().assign(t.id, null)
    toastUndo(`Règle créée pour « ${t.label} »`, () => restoreSettings(snapshot))
  }

  const reclassify = (target: string) => {
    if (target === AUTO) return settings.assign(t.id, null)
    settings.assign(t.id, target)
    const name =
      settings.lines.find((l) => l.id === target)?.name ?? settings.categories.find((c) => c.id === target)?.name
    // La règle est proposée au moment où elle sert, puis disparaît avec le toast.
    toast(`« ${t.label} » classée en ${name}`, { action: { label: 'Toujours', run: createRule } })
  }

  return (
    <>
      <SheetHeader className="border-b pr-12">
        <SheetTitle className="truncate">{t.label}</SheetTitle>
        <SheetDescription>{formatLongDate(t.date)}</SheetDescription>
        <Amount
          cents={t.amount}
          sign
          tone={internal ? 'muted' : 'auto'}
          className="mt-2 block text-3xl font-medium"
        />
      </SheetHeader>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {resolution && (
          <section className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-xs text-muted-foreground">
              Catégorie
              {resolution.source === 'rule' && <span>· par une règle</span>}
              {resolution.source === 'manual' && <span>· choisie à la main</span>}
              {resolution.source === 'manual' && fromAi && (
                <Sparkles className="size-3 text-ai" aria-label="proposée par Gemini" />
              )}
            </h3>
            <CategoryPicker
              label={`Catégorie de ${t.label}`}
              value={resolution.lineId ?? resolution.categoryId}
              onChange={reclassify}
              withLines={t.account === 'bourso'}
              className="h-10 w-full"
              after={
                resolution.source === 'manual'
                  ? [
                      {
                        value: AUTO,
                        label: 'Revenir aux règles',
                        icon: <RotateCcw className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
                        group: 'Classement',
                      },
                    ]
                  : []
              }
            />
            {resolution.source === 'manual' && (
              <button
                type="button"
                onClick={createRule}
                className="flex min-h-10 w-full items-center gap-2 rounded-lg px-1 text-left text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                <Wand2 className="size-4 shrink-0" aria-hidden />
                <span className="truncate">Toujours classer « {t.label} » ainsi</span>
              </button>
            )}
          </section>
        )}

        {canFlag && (
          <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border p-3">
            <span className="text-sm">
              Dépense exceptionnelle
              <span className="mt-0.5 block text-xs text-muted-foreground">
                Garde sa catégorie mais sort du budget du mois : elle n'entame pas la marge. Pour un
                achat rare, une avance remboursée…
              </span>
            </span>
            <input
              type="checkbox"
              checked={exceptional}
              onChange={() => toggleExceptional(t.id)}
              className={cn('mt-0.5 size-5 shrink-0 accent-foreground')}
            />
          </label>
        )}

        <dl className="divide-y rounded-xl border text-sm">
          <Row label="Compte">{ACCOUNTS[t.account].name}</Row>
          <Row label="Type">{internal ? `${KIND_LABEL[t.kind]} interne` : KIND_LABEL[t.kind]}</Row>
          {t.rawLabel !== t.label && (
            <Row label="Libellé bancaire">
              <span className="num text-xs break-all">{t.rawLabel}</span>
            </Row>
          )}
          {t.note && t.note !== t.label && <Row label="Détail">{t.note}</Row>}
          {t.flow === 'self' && <Row label="Rapprochement">À mon nom, sans opération en face</Row>}
        </dl>

        <button
          type="button"
          onClick={() => {
            closeTransaction()
            onSearch(t.label)
          }}
          className="flex min-h-10 w-full items-center gap-2 rounded-lg px-1 text-left text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <Search className="size-4 shrink-0" aria-hidden />
          <span className="truncate">Toutes les opérations « {t.label} »</span>
        </button>
      </div>
    </>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-3 py-2.5">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  )
}

function formatLongDate(date: string): string {
  const text = new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return text.charAt(0).toUpperCase() + text.slice(1)
}
