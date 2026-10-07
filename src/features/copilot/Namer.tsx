import { useAction } from 'convex/react'
import { CalendarDays, Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Picker } from '@/components/Picker'
import { namingCandidates } from '@/domain/ai/naming'
import { formatMonth } from '@/domain/budgetMonth'
import { haptic } from '@/lib/haptics'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { toast, toastUndo } from '@/store/toast'
import { api } from '../../../convex/_generated/api'
import { AiLoader } from './AiLoader'
import { errorMessage } from './errors'

/**
 * Nommage par Gemini des opérations déjà classées qui n'ont ni libellé choisi ni description, un
 * mois à la fois. Les propositions s'appliquent d'un coup ; « Annuler » les retire toutes.
 */
export function Namer({ available }: { available: boolean }) {
  const transactions = useLedger((s) => s.transactions)
  const settings = useSettings()
  const name = useAction(api.ai.name)
  const [busy, setBusy] = useState(false)

  // Mois où il reste à nommer, du plus récent au plus ancien, avec leur nombre d'opérations.
  const pending = useMemo(() => namingCandidates(transactions, undefined, settings), [transactions, settings])
  const months = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of pending) counts.set(t.budgetMonth, (counts.get(t.budgetMonth) ?? 0) + 1)
    return [...counts].sort(([a], [b]) => b.localeCompare(a))
  }, [pending])
  const [chosen, setChosen] = useState<string | null>(null)
  // Un mois entièrement nommé laisse la place au plus récent de ceux qui restent.
  const month = months.some(([m]) => m === chosen) ? chosen! : months[0]?.[0]

  const run = async (m: string) => {
    setBusy(true)
    try {
      const { suggestions } = await name({ month: m })
      if (suggestions.length === 0) {
        toast('Rien à renommer')
        return
      }
      useLedger.getState().nameMany(suggestions.map(({ transactionId, ...naming }) => ({ txId: transactionId, ...naming })))
      haptic('success')
      toastUndo(`${suggestions.length} opération${suggestions.length > 1 ? 's' : ''} nommée${suggestions.length > 1 ? 's' : ''}`, () =>
        useLedger.getState().nameMany(suggestions.map((s) => ({ txId: s.transactionId, label: null, description: null }))),
      )
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-xl border border-ai/25 bg-card p-4">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        {busy ? (
          <AiLoader label={`Budgette nomme ${month ? formatMonth(month).toLowerCase() : 'tes opérations'}…`} />
        ) : (
          <p className="text-sm">
            <span className="num">{pending.length}</span> opération{pending.length > 1 ? 's' : ''} à nommer
          </p>
        )}
        {available ? (
          !busy &&
          month && (
            <div className="flex flex-wrap items-center gap-2">
              {months.length > 1 && (
                <Picker
                  label="Mois à nommer"
                  value={month}
                  onChange={setChosen}
                  className="w-auto"
                  options={months.map(([m, count]) => ({
                    value: m,
                    label: `${formatMonth(m)} · ${count}`,
                    icon: <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
                  }))}
                />
              )}
              <Button size="sm" onClick={() => void run(month)} className="bg-ai text-ai-foreground hover:bg-ai/85">
                <Sparkles />
                {months.length > 1 ? 'Nommer' : 'Nommer avec Gemini'}
              </Button>
            </div>
          )
        ) : (
          <p className="text-xs text-muted-foreground">Gemini n'est pas configuré : nommez depuis chaque opération.</p>
        )}
      </div>
    </section>
  )
}
