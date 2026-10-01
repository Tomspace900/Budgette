import { useAction } from 'convex/react'
import { CalendarDays, Check, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Picker } from '@/components/Picker'
import { classificationCandidates, type Suggestion } from '@/domain/ai/classify'
import { formatMonth } from '@/domain/budgetMonth'
import { isSystemCategory, merchantKey, resolveCategory } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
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

/** Avis de Gemini sur un marchand : toutes ses opérations du mois, une seule catégorie. */
interface MerchantSuggestion {
  key: string
  transactions: Transaction[]
  suggestion: Suggestion
}

/**
 * Classement par Gemini des opérations restées en Divers, un mois à la fois, puis revue par
 * marchand avant validation. Un classement validé est mémorisé pour le marchand : les mois
 * suivants n'ont plus à le revoir.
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

  // Mois où il reste à classer, du plus récent au plus ancien, avec leur nombre d'opérations.
  const pending = useMemo(() => classificationCandidates(transactions, undefined, settings), [transactions, settings])
  const months = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of pending) counts.set(t.budgetMonth, (counts.get(t.budgetMonth) ?? 0) + 1)
    return [...counts].sort(([a], [b]) => b.localeCompare(a))
  }, [pending])
  const [chosen, setChosen] = useState<string | null>(null)
  // Un mois entièrement classé laisse la place au plus récent de ceux qui restent.
  const month = months.some(([m]) => m === chosen) ? chosen! : months[0]?.[0]

  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions])
  const suggestions = ai.suggestions.filter((s) => byId.has(s.transactionId))

  const currentOf = (s: Suggestion) => resolveCategory(byId.get(s.transactionId)!, settings).categoryId
  // Une ligne change quelque chose si la catégorie retenue diffère de celle en place.
  const changes = (s: Suggestion) => s.categoryId === null || s.categoryId !== currentOf(s)

  // Une ligne par marchand : Gemini l'a jugé une fois pour toutes ses opérations.
  const merchants = useMemo(() => {
    const groups = new Map<string, MerchantSuggestion>()
    for (const s of suggestions) {
      const t = byId.get(s.transactionId)!
      const key = merchantKey(t.label)
      const group = groups.get(key)
      if (group) group.transactions.push(t)
      else groups.set(key, { key, transactions: [t], suggestion: s })
    }
    return [...groups.values()]
  }, [suggestions, byId])
  const changing = merchants.filter((m) => changes(m.suggestion))
  const kept = merchants.filter((m) => !changes(m.suggestion))
  const reviewedMonths = [...new Set(suggestions.map((s) => byId.get(s.transactionId)!.budgetMonth))]

  /** Analyse les mois donnés, les uns après les autres ; les propositions s'ajoutent à la revue. */
  const run = async (list: string[]) => {
    setBusy(true)
    setError(null)
    try {
      let found: Suggestion[] = []
      for (const m of list) {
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

  // Après un import : l'analyse part d'elle-même, une seule fois, même si l'écran est rouvert, sur
  // le plus récent des mois importés ; les autres se classent ensuite un par un.
  useEffect(() => {
    if (!autoRun || !available || busy || lastAutoRun === autoRun.id) return
    lastAutoRun = autoRun.id
    const latest = autoRun.months.filter((m) => months.some(([p]) => p === m)).sort().at(-1)
    if (latest) {
      setChosen(latest)
      void run([latest])
    }
  })

  const choose = (key: string, value: string) =>
    ai.setSuggestions(
      ai.suggestions.map((s) =>
        merchantKey(byId.get(s.transactionId)?.label ?? '') === key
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
      `${changing.length} marchand${changing.length > 1 ? 's' : ''} reclassé${changing.length > 1 ? 's' : ''}` +
        (kept.length > 0 ? `, ${kept.length} confirmé${kept.length > 1 ? 's' : ''}` : ''),
    )
  }

  const row = ({ key, transactions: list, suggestion: s }: MerchantSuggestion) => {
    const value = s.categoryId ?? `${NEW_PREFIX}${s.newCategory}`
    const label = list[0].label
    return (
      <li key={key} className="flex items-center gap-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">
            {label}
            {list.length > 1 && <span className="num text-xs text-muted-foreground"> × {list.length}</span>}
          </p>
          <p className="line-clamp-2 text-xs text-muted-foreground sm:line-clamp-1" title={s.reason}>
            <Amount cents={list.reduce((sum, t) => sum + t.amount, 0)} tone="auto" />
            {s.reason && <> · {s.reason}</>}
          </p>
        </div>
        <CategoryPicker
          label={`Catégorie de ${label}`}
          value={value}
          onChange={(next) => choose(key, next)}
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
  const group = (title: string, list: MerchantSuggestion[]) =>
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
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
          {busy ? (
            <AiLoader label={`Budgette classe ${month ? formatMonth(month).toLowerCase() : 'tes opérations'}…`} />
          ) : (
            <p className="text-sm">
              <span className="num">{pending.length}</span> opération{pending.length > 1 ? 's' : ''} à classer
            </p>
          )}
          {available ? (
            !busy &&
            month && (
              <div className="flex flex-wrap items-center gap-2">
                {months.length > 1 && (
                  <Picker
                    label="Mois à classer"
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
                <Button size="sm" onClick={() => void run([month])} className="bg-ai text-ai-foreground hover:bg-ai/85">
                  <Sparkles />
                  {months.length > 1 ? 'Classer' : 'Classer avec Gemini'}
                </Button>
              </div>
            )
          ) : (
            <p className="text-xs text-muted-foreground">Gemini n'est pas configuré : classez à la main ci-dessous.</p>
          )}
        </div>
      ) : (
        <>
          <h2 className="text-sm font-medium">{reviewedMonths.map((m) => formatMonth(m)).join(', ')}</h2>
          {group('Reclassés', changing)}
          {group('Inchangés', kept)}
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
