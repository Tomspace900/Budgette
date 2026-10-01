import { useAction } from 'convex/react'
import { Check, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { CategoryPicker } from '@/components/CategoryPicker'
import { classificationCandidates, type Suggestion } from '@/domain/ai/classify'
import { isSystemCategory, resolveCategory } from '@/domain/settings'
import { haptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { rememberMerchant, useSettings } from '@/store/settings'
import { api } from '../../../convex/_generated/api'
import { toast } from '@/store/toast'
import { AiLoader } from './AiLoader'
import { errorMessage } from './errors'

/** Dernière analyse d'après import déjà lancée. */
let lastAutoRun: number | null = null

/** Préfixe de valeur du sélecteur pour une catégorie que Gemini propose de créer. */
const NEW_PREFIX = 'new:'

/**
 * Classement par Gemini des opérations restées en Divers ou classées par le seul code marchand,
 * puis revue avant validation. Un reclassement validé est mémorisé pour le marchand.
 */
export function Classifier({
  available,
  autoRun,
}: {
  available: boolean
  /** Analyse lancée d'office (après un import), sur ces mois ; l'identifiant évite de la rejouer. */
  autoRun?: { id: number; months: string[] } | null
}) {
  const transactions = useLedger((s) => s.transactions)
  const settings = useSettings()
  const ai = useAi()
  const classify = useAction(api.ai.classify)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Tout l'historique : la liste des opérations n'est plus découpée par mois.
  const pending = useMemo(() => classificationCandidates(transactions, undefined, settings), [transactions, settings])
  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions])
  const suggestions = ai.suggestions.filter((s) => byId.has(s.transactionId))

  const currentOf = (s: Suggestion) => resolveCategory(byId.get(s.transactionId)!, settings).categoryId
  // Une ligne change quelque chose si la catégorie retenue diffère de celle en place.
  const changes = (s: Suggestion) => s.categoryId === null || s.categoryId !== currentOf(s)
  const changing = suggestions.filter(changes)
  const kept = suggestions.filter((s) => !changes(s))

  /**
   * Analyse les mois donnés, les uns après les autres (par défaut, ceux où il reste à classer,
   * du plus récent au plus ancien) : tout ce qui y reste, même déjà vu lors d'une revue
   * abandonnée. Les propositions s'ajoutent à la revue.
   */
  const run = async (months: string[] = [...new Set(pending.map((t) => t.budgetMonth))].sort().reverse()) => {
    setBusy(true)
    setError(null)
    try {
      let found: Suggestion[] = []
      for (const m of months) {
        const result = await classify({ month: m, allowNewCategories: ai.allowNewCategories })
        found = [...found, ...result.suggestions]
      }
      ai.setSuggestions([...useAi.getState().suggestions, ...found])
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  // Après un import : l'analyse part d'elle-même, une seule fois, même si l'écran est rouvert.
  useEffect(() => {
    if (!autoRun || !available || busy || lastAutoRun === autoRun.id) return
    lastAutoRun = autoRun.id
    void run(autoRun.months)
  })

  const choose = (transactionId: string, value: string) =>
    ai.setSuggestions(
      ai.suggestions.map((s) =>
        s.transactionId === transactionId
          ? { ...s, categoryId: value.startsWith(NEW_PREFIX) ? null : value }
          : s,
      ),
    )

  /**
   * Applique d'un coup tout ce qui a été relu. Les opérations laissées en place sont confirmées :
   * leur marchand est mémorisé lui aussi, elles ne sont plus « à classer ».
   */
  const validate = () => {
    for (const s of suggestions) {
      const t = byId.get(s.transactionId)!
      if (!changes(s)) {
        rememberMerchant(t.label, currentOf(s))
        continue
      }
      let categoryId = s.categoryId
      if (!categoryId) {
        // Plusieurs lignes peuvent partager la même nouvelle catégorie : on ne la crée qu'une fois.
        const state = useSettings.getState()
        const name = s.newCategory!
        categoryId =
          state.categories.find((c) => !isSystemCategory(c.id) && c.name.toLowerCase() === name.toLowerCase())?.id ??
          state.addCategory(name)
      }
      useSettings.getState().assign(s.transactionId, categoryId, { fromAi: true })
      // Mémoire : les prochaines opérations de ce marchand seront classées sans Gemini.
      rememberMerchant(t.label, categoryId)
    }
    ai.setSuggestions([])
    haptic('success')
    toast(
      `${changing.length} reclassée${changing.length > 1 ? 's' : ''}` +
        (kept.length > 0 ? `, ${kept.length} confirmée${kept.length > 1 ? 's' : ''}` : ''),
    )
  }

  const row = (s: Suggestion) => {
    const t = byId.get(s.transactionId)!
    const value = s.categoryId ?? `${NEW_PREFIX}${s.newCategory}`
    return (
      <li key={s.transactionId} className="flex items-center gap-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">{t.label}</p>
          <p className="line-clamp-2 text-xs text-muted-foreground sm:line-clamp-1" title={s.reason}>
            <Amount cents={t.amount} />
            {s.reason && <> · {s.reason}</>}
          </p>
        </div>
        <CategoryPicker
          label={`Catégorie de ${t.label}`}
          value={value}
          onChange={(next) => choose(s.transactionId, next)}
          muted={!changes(s)}
          className={cn('w-40 shrink-0 sm:w-48', changes(s) && 'border-ai/40')}
          after={
            s.newCategory
              ? [
                  {
                    value: `${NEW_PREFIX}${s.newCategory}`,
                    label: `Nouvelle : ${s.newCategory}`,
                    icon: <Sparkles className="size-3.5 shrink-0 text-ai" aria-hidden />,
                  },
                ]
              : []
          }
        />
      </li>
    )
  }
  const group = (title: string, list: Suggestion[]) =>
    list.length > 0 && (
      <div>
        <h3 className="text-xs text-muted-foreground">
          {title} · <span className="num">{list.length}</span>
        </h3>
        <ul className="divide-y">{list.map(row)}</ul>
      </div>
    )

  return (
    <section className="space-y-3 rounded-xl border border-ai/25 bg-card p-4">
      {suggestions.length === 0 ? (
        <div className="flex min-h-8 items-center justify-between gap-3">
          {busy ? (
            <AiLoader label="Budgette classe tes opérations…" />
          ) : (
            <p className="text-sm">
              <span className="num">{pending.length}</span> opération{pending.length > 1 ? 's' : ''} à classer
            </p>
          )}
          {available ? (
            !busy && (
              <Button size="sm" disabled={pending.length === 0} onClick={() => void run()} className="bg-ai text-ai-foreground hover:bg-ai/85">
                <Sparkles />
                Classer avec Gemini
              </Button>
            )
          ) : (
            <p className="text-xs text-muted-foreground">Gemini n'est pas configuré : classez à la main ci-dessous.</p>
          )}
        </div>
      ) : (
        <>
          {group('Reclassées', changing)}
          {group('Inchangées', kept)}
          <div className="flex items-center gap-2 pt-1">
            <Button size="sm" onClick={validate} className="bg-ai text-ai-foreground hover:bg-ai/85">
              <Check />
              Valider
            </Button>
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => ai.setSuggestions([])}>
              Annuler
            </Button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-loss">
          {error}
        </p>
      )}
    </section>
  )
}
