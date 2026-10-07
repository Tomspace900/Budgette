import { useAction } from 'convex/react'
import { Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { namingCandidates } from '@/domain/ai/naming'
import { haptic } from '@/lib/haptics'
import { useLedger } from '@/store/ledger'
import { toast, toastUndo } from '@/store/toast'
import { api } from '../../../convex/_generated/api'
import { AiLoader } from './AiLoader'
import { errorMessage } from './errors'

/**
 * Fait nommer et décrire par Gemini les opérations du mois qui n'ont encore ni libellé choisi ni
 * description. Les propositions s'appliquent d'un coup ; « Annuler » les retire toutes.
 */
export function NameMonth({ month }: { month: string }) {
  const transactions = useLedger((s) => s.transactions)
  const name = useAction(api.ai.name)
  const [busy, setBusy] = useState(false)
  const count = useMemo(() => namingCandidates(transactions, month).length, [transactions, month])

  if (busy) return <AiLoader label="Budgette nomme le mois…" />
  if (count === 0) return null

  const run = async () => {
    setBusy(true)
    try {
      const { suggestions } = await name({ month })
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
    <button
      type="button"
      onClick={() => void run()}
      className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-ai transition-colors hover:bg-ai/10"
    >
      <Sparkles className="size-3" aria-hidden />
      Nommer · <span className="num">{count}</span>
    </button>
  )
}
