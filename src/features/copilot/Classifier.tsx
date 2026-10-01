import { useAction } from 'convex/react'
import { Check, LoaderCircle, Sparkles, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { CategoryPicker } from '@/components/CategoryPicker'
import { classificationCandidates, type Suggestion } from '@/domain/ai/classify'
import { formatMonth } from '@/domain/budgetMonth'
import { merchantKey, resolveCategory } from '@/domain/settings'
import { haptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { rememberMerchant, useSettings } from '@/store/settings'
import { api } from '../../../convex/_generated/api'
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
  month,
  available,
  autoRun,
}: {
  month: string
  available: boolean
  /** Analyse lancée d'office (après un import), sur ces mois ; l'identifiant évite de la rejouer. */
  autoRun?: { id: number; months: string[] } | null
}) {
  const transactions = useLedger((s) => s.transactions)
  const settings = useSettings()
  const ai = useAi()
  const classify = useAction(api.ai.classify)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ error: boolean; text: string } | null>(null)
  const [showKept, setShowKept] = useState(false)

  const inMonth = useMemo(
    () => classificationCandidates(transactions, month, settings, new Set()),
    [transactions, month, settings],
  )
  // Une opération, ou un marchand, déjà analysés ne sont pas renvoyés à chaque clic.
  const pending = useMemo(
    () => classificationCandidates(transactions, month, settings, new Set(ai.reviewedIds)).length,
    [transactions, month, settings, ai.reviewedIds],
  )
  const reviewed = inMonth.length - pending
  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions])
  const suggestions = ai.suggestions.filter((s) => byId.has(s.transactionId))

  const currentOf = (s: Suggestion) => resolveCategory(byId.get(s.transactionId)!, settings)!.categoryId
  // Une ligne change quelque chose si la catégorie retenue diffère de celle en place.
  const changes = (s: Suggestion) => s.categoryId === null || s.categoryId !== currentOf(s)
  const changing = suggestions.filter(changes)
  const kept = suggestions.filter((s) => !changes(s))

  /** Analyse les mois donnés, les uns après les autres ; les propositions s'ajoutent à la revue. */
  const run = async (months: string[] = [month]) => {
    setBusy(true)
    setNote(null)
    try {
      let analysed = 0
      let found: Suggestion[] = []
      for (const m of months) {
        const result = await classify({ month: m, allowNewCategories: ai.allowNewCategories })
        analysed += result.analysed
        found = [...found, ...result.suggestions]
      }
      ai.setSuggestions([...useAi.getState().suggestions, ...found])
      setNote({
        error: false,
        text: `${analysed} opération${analysed > 1 ? 's analysées' : ' analysée'}. Relisez les propositions, corrigez si besoin, puis validez.`,
      })
    } catch (e) {
      setNote({ error: true, text: errorMessage(e) })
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
          state.categories.find((c) => c.name.toLowerCase() === name.toLowerCase())?.id ??
          state.addCategory(name)
      }
      useSettings.getState().assign(s.transactionId, categoryId, { fromAi: true })
      // Mémoire : les prochaines opérations de ce marchand seront classées sans Gemini.
      rememberMerchant(t.label, categoryId)
    }
    ai.setSuggestions([])
    haptic('success')
    setNote({
      error: false,
      text:
        `${changing.length} opération${changing.length > 1 ? 's reclassées' : ' reclassée'}` +
        (kept.length > 0 ? `, ${kept.length} confirmée${kept.length > 1 ? 's' : ''}.` : '.'),
    })
  }

  return (
    <section className="space-y-3 rounded-xl border border-ai/25 bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-medium">
            <Sparkles className="size-3.5 text-ai" aria-hidden /> Classement automatique
          </h2>
          <p className="text-xs text-muted-foreground">
            <span className="num">{pending}</span> opération{pending > 1 ? 's' : ''} à vérifier en{' '}
            {formatMonth(month).toLowerCase()} (en Divers ou classées par le seul code marchand)
            {reviewed > 0 && (
              <>
                {' · '}
                <span className="num">{reviewed}</span> déjà analysée{reviewed > 1 ? 's' : ''}{' '}
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-foreground"
                  onClick={() => {
                    // Le cache est par marchand : on oublie aussi les analyses des autres mois.
                    const keys = new Set(inMonth.map((t) => merchantKey(t.label)))
                    ai.forgetReviewed(transactions.filter((t) => keys.has(merchantKey(t.label))).map((t) => t.id))
                    setNote(null)
                  }}
                >
                  Réanalyser
                </button>
              </>
            )}
          </p>
        </div>
        {available && (
          <Button size="sm" disabled={busy || pending === 0} onClick={() => void run()} className="bg-ai text-ai-foreground hover:bg-ai/85">
            {busy ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
            Classer avec Gemini
          </Button>
        )}
      </div>

      {!available && (
        <p className="text-xs text-muted-foreground">
          Gemini n'est pas configuré : voir Réglages → Compte. Vous pouvez classer à la main ci-dessous.
        </p>
      )}

      {available && (
      <label className="flex items-center gap-2.5 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={ai.allowNewCategories}
          onChange={(e) => ai.setAllowNewCategories(e.target.checked)}
          className="accent-foreground"
        />
        Autoriser Gemini à proposer de nouvelles catégories (au moins deux opérations chacune)
      </label>
      )}

      {note && (
        <p role="status" className={cn('text-xs', note.error ? 'text-loss' : 'text-muted-foreground')}>
          {note.text}
        </p>
      )}

      {suggestions.length > 0 && (
        <>
          <ul className="divide-y rounded-xl border bg-card">
            {[...changing, ...(showKept ? kept : [])].map((s) => {
              const t = byId.get(s.transactionId)!
              const value = s.categoryId ?? `${NEW_PREFIX}${s.newCategory}`
              return (
                <li key={s.transactionId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 pr-2 pl-4">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex items-baseline gap-2 text-sm">
                      <span className={cn('truncate', !changes(s) && 'text-muted-foreground')}>{t.label}</span>
                      <Amount cents={t.amount} className="text-xs text-muted-foreground" />
                    </p>
                    {s.reason && <p className="mt-0.5 text-xs text-muted-foreground">{s.reason}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <CategoryPicker
                      label={`Catégorie proposée pour ${t.label}`}
                      value={value}
                      onChange={(next) => choose(s.transactionId, next)}
                      muted={!changes(s)}
                      className={cn('w-52', changes(s) && 'border-ai/40')}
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
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Retirer ${t.label} de la revue`}
                      className="text-muted-foreground"
                      onClick={() => ai.dismiss([s.transactionId])}
                    >
                      <X />
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={validate} className="bg-ai text-ai-foreground hover:bg-ai/85">
              <Check />
              {changing.length > 0
                ? `Valider ${changing.length} reclassement${changing.length > 1 ? 's' : ''}`
                : 'Tout confirmer en place'}
            </Button>
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => ai.setSuggestions([])}>
              Tout ignorer
            </Button>
            {kept.length > 0 && (
              <button
                type="button"
                className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                onClick={() => setShowKept(!showKept)}
              >
                {showKept ? 'Masquer' : 'Voir'} les {kept.length} confirmée{kept.length > 1 ? 's' : ''} en place
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
