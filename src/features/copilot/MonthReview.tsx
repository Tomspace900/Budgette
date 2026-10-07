import { useAction } from 'convex/react'
import { Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { type ReviewCandidate, reviewCandidates, type ReviewProposal } from '@/domain/ai/review'
import { formatMonth } from '@/domain/budgetMonth'
import { shownLabel } from '@/domain/labels'
import { todayIso } from '@/domain/pace'
import type { Transaction } from '@/domain/types'
import { haptic } from '@/lib/haptics'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'
import { AiLoader } from './AiLoader'
import { errorMessage } from './errors'

const formatDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/**
 * Revue du mois : le code repère les points qui demandent un jugement (grosses dépenses, dépenses
 * récurrentes sans ligne prévue, catégories en hausse), Gemini propose quoi en faire, et chaque
 * proposition s'applique ou s'ignore. Un point ignoré ne revient pas.
 */
export function MonthReview({
  month,
  onOpen,
}: {
  month: string
  /** Montre des opérations (la liste de l'Aperçu). */
  onOpen: (title: string, transactions: Transaction[]) => void
}) {
  const transactions = useLedger((s) => s.transactions)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const settings = useSettings()
  const monthReview = useAi((s) => s.monthReview)
  const setMonthReview = useAi((s) => s.setMonthReview)
  const review = useAction(api.ai.review)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const exceptionalSet = useMemo(() => new Set(exceptionalIds), [exceptionalIds])
  const candidates = useMemo(
    () => reviewCandidates(transactions, month, settings, exceptionalSet),
    [transactions, month, settings, exceptionalSet],
  )
  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions])
  const proposals = new Map((monthReview?.month === month ? monthReview.proposals : []).map((p) => [p.key, p]))
  // Un point appliqué disparaît de lui-même : il n'est plus repéré.
  const reviewed = candidates.filter((c) => proposals.has(c.key))
  const pending = candidates.length - reviewed.length

  if (candidates.length === 0 && !error) return null

  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await review({ month, today: todayIso() })
      setMonthReview({ month, proposals: result.proposals })
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const categoryName = (id: string) => settings.categories.find((c) => c.id === id)?.name ?? ''
  const listOf = (c: ReviewCandidate) =>
    (c.kind === 'large' ? [c.transactionId] : c.transactionIds).map((id) => byId.get(id)).filter((t): t is Transaction => !!t)

  const apply = (c: ReviewCandidate, p: ReviewProposal) => {
    const state = useSettings.getState()
    if (c.kind === 'large' && p.decision === 'smooth') {
      state.smooth(c.transactionId, p.months!)
      toast(`Lissée sur ${p.months} mois`)
    } else if (c.kind === 'large' && p.decision === 'exceptional') {
      if (!useLedger.getState().exceptionalIds.includes(c.transactionId)) useLedger.getState().toggleExceptional(c.transactionId)
      toast('Exceptionnelle, hors budget')
    } else if (c.kind === 'recurring' && p.decision === 'line') {
      // La ligne prévue part de ce mois ; une règle sur le libellé y rattache les paiements.
      const id = state.addPlanned(p.name!)
      state.setTargets(month, (t) => ({ ...t, planned: { ...t.planned, [id]: c.amount } }))
      state.addRule({ merchant: c.label, categoryId: c.categoryId, plannedId: id })
      toast(`Ligne « ${p.name} » créée`)
    }
    haptic('success')
  }

  const title = (c: ReviewCandidate) => {
    if (c.kind === 'drift') return categoryName(c.categoryId)
    const t = byId.get(c.kind === 'large' ? c.transactionId : c.transactionIds.at(-1)!)
    return t ? shownLabel(t) : c.kind === 'recurring' ? c.label : ''
  }

  const detail = (c: ReviewCandidate) => {
    if (c.kind === 'large') {
      const t = byId.get(c.transactionId)
      return (
        t && (
          <>
            <span className="num">{formatDay(t.date)}</span> · <Amount cents={t.amount} /> · {categoryName(c.categoryId)}
          </>
        )
      )
    }
    if (c.kind === 'recurring') {
      return (
        <>
          <span className="num">{c.months}</span> mois sur six · <Amount cents={-c.amount} /> · {categoryName(c.categoryId)}
        </>
      )
    }
    return (
      <>
        <Amount cents={c.actual} /> ce mois · <Amount cents={c.average} /> en moyenne
      </>
    )
  }

  const proposal = (c: ReviewCandidate, p: ReviewProposal) => {
    if (p.decision === 'smooth') return `Lisser sur ${p.months} mois`
    if (p.decision === 'exceptional') return 'Exceptionnelle, hors budget'
    if (p.decision === 'line' && c.kind === 'recurring') return `Ligne prévue « ${p.name} »`
    return undefined
  }

  return (
    <section className="space-y-3 rounded-xl border border-ai/25 bg-card p-4">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Revue de {formatMonth(month).toLowerCase()}</h2>
        {busy ? (
          <AiLoader label="Budgette relit le mois…" />
        ) : (
          pending > 0 && (
            <Button size="sm" onClick={() => void run()} className="bg-ai text-ai-foreground hover:bg-ai/85">
              <Sparkles />
              {pending} point{pending > 1 ? 's' : ''} à revoir
            </Button>
          )
        )}
      </div>
      {reviewed.length > 0 && (
        <ul className="divide-y">
          {reviewed.map((c) => {
            const p = proposals.get(c.key)!
            const action = proposal(c, p)
            return (
              <li key={c.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                <button
                  type="button"
                  onClick={() => onOpen(title(c) ?? '', listOf(c))}
                  className="min-w-0 flex-1 basis-60 cursor-pointer text-left"
                >
                  <p className="truncate text-sm">{title(c)}</p>
                  <p className="truncate text-xs text-muted-foreground">{detail(c)}</p>
                  {action && <p className="mt-1 text-sm text-ai">{action}</p>}
                  {p.reason && <p className="line-clamp-2 text-xs text-muted-foreground">{p.reason}</p>}
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  {action && (
                    <Button size="sm" onClick={() => apply(c, p)} className="bg-ai text-ai-foreground hover:bg-ai/85">
                      Appliquer
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => useSettings.getState().dismissReview(c.key)}>
                    {action ? 'Ignorer' : 'Vu'}
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-xs text-loss">
          {error}
        </p>
      )}
    </section>
  )
}
