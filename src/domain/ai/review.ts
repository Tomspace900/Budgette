import { computeBase, smoothingOf } from '../budget'
import { shiftMonth } from '../budgetMonth'
import { envelopeOf, envelopeTarget, merchantKey, natureOf, resolveCategory, type Settings, targetsFor } from '../settings'
import { categoryAverages } from '../trends'
import type { Transaction } from '../types'

/**
 * Point que la revue du mois soumet à Gemini, repéré par le code. Sa clé reste la même d'une
 * analyse à l'autre : un point ignoré ne revient pas (`Settings.reviewDismissed`).
 */
export type ReviewCandidate =
  | {
      kind: 'large'
      key: string
      transactionId: string
      categoryId: string
      /** Cible mensuelle de l'enveloppe de sa catégorie, en centimes. */
      envelope: number
      /** Dépense médiane de sa catégorie sur les douze mois précédents, ou null sans historique. */
      median: number | null
    }
  | {
      kind: 'recurring'
      key: string
      label: string
      categoryId: string
      transactionIds: string[]
      /** Mois où la dépense revient. */
      months: number
      /** Montant habituel (médiane), positif, en centimes. */
      amount: number
    }
  | {
      kind: 'drift'
      key: string
      categoryId: string
      transactionIds: string[]
      /** Dépense du mois, hors exceptionnelles, et moyenne des mois précédents, en centimes. */
      actual: number
      average: number
    }

/** Ce que Gemini propose pour un point. */
export interface ReviewProposal {
  key: string
  /** Lisser sur `months` mois, rendre exceptionnelle, créer la ligne prévue `name`, ou rien. */
  decision: 'smooth' | 'exceptional' | 'line' | 'none'
  months?: number
  name?: string
  reason: string
}

/** Une grosse dépense : au moins 100 €, et lourde face à son enveloppe ou à sa catégorie. */
const LARGE_MIN = 10_000
/** Part de la cible mensuelle de son enveloppe à partir de laquelle une dépense pèse. */
const LARGE_ENVELOPE_SHARE = 0.5
/** Multiple de la dépense médiane de sa catégorie à partir duquel une dépense détonne. */
const LARGE_MEDIAN_FACTOR = 4
/** Sans enveloppe ni historique pour comparer, seuil d'une grosse dépense. */
const LARGE_ALONE = 30_000
/** Mois d'historique pour la médiane d'une catégorie. */
const MEDIAN_MONTHS = 12

/** Une dépense récurrente : au moins trois mois sur les six derniers, mois revu compris… */
const RECURRING_WINDOW = 6
const RECURRING_MIN = 3
/** … à un montant stable : chaque paiement à 15 % au plus de la médiane. */
const RECURRING_SPREAD = 0.15

/** Une catégorie en hausse : une fois et demie sa moyenne des six mois précédents, et 50 € de plus. */
const DRIFT_FACTOR = 1.5
const DRIFT_MIN = 5_000
const DRIFT_MONTHS = 6

/** Durée de lissage acceptée, comme dans la fiche d'une opération. */
const SMOOTH_MIN = 2
const SMOOTH_MAX = 60

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

/**
 * Points du mois à soumettre à Gemini, choisis par le code : grosses dépenses du mois, dépenses
 * qui reviennent chaque mois sans ligne prévue, catégories très au-dessus de leur moyenne. Une
 * dépense déjà lissée, exceptionnelle ou rattachée à une ligne prévue n'en est plus un ; un point
 * ignoré non plus.
 */
export function reviewCandidates(
  transactions: Transaction[],
  month: string,
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): ReviewCandidate[] {
  const dismissed = new Set(settings.reviewDismissed ?? [])
  // Dépenses ordinaires : ni exceptionnelles, ni lissées, ni rattachées à une ligne prévue.
  const ordinary = transactions.flatMap((t) => {
    if (t.amount >= 0 || t.flow === 'internal' || exceptionalIds.has(t.id)) return []
    const { categoryId, plannedId } = resolveCategory(t, settings)
    if (natureOf(categoryId, settings) !== 'expense' || plannedId || smoothingOf(t, settings) !== undefined) return []
    return [{ t, categoryId }]
  })

  const recurring: ReviewCandidate[] = []
  const recurringIds = new Set<string>()
  const window = shiftMonth(month, 1 - RECURRING_WINDOW)
  const byLabel = new Map<string, typeof ordinary>()
  for (const entry of ordinary) {
    if (entry.t.budgetMonth < window || entry.t.budgetMonth > month) continue
    const key = merchantKey(entry.t.label)
    byLabel.set(key, [...(byLabel.get(key) ?? []), entry])
  }
  for (const [label, list] of byLabel) {
    const months = new Set(list.map((e) => e.t.budgetMonth))
    if (!months.has(month) || months.size < RECURRING_MIN) continue
    const amount = median(list.map((e) => -e.t.amount))
    if (list.some((e) => Math.abs(-e.t.amount - amount) > amount * RECURRING_SPREAD)) continue
    const latest = list.reduce((a, b) => (b.t.date > a.t.date ? b : a))
    for (const e of list) recurringIds.add(e.t.id)
    recurring.push({
      kind: 'recurring',
      key: `recurring:${label}`,
      label: latest.t.label,
      categoryId: latest.categoryId,
      transactionIds: list.map((e) => e.t.id),
      months: months.size,
      amount,
    })
  }

  const targets = targetsFor(settings, month)
  const since = shiftMonth(month, -MEDIAN_MONTHS)
  const large: ReviewCandidate[] = ordinary
    .filter(({ t }) => t.budgetMonth === month && -t.amount >= LARGE_MIN && !recurringIds.has(t.id))
    .flatMap(({ t, categoryId }) => {
      const envelope = envelopeTarget(envelopeOf(categoryId, settings), targets)
      const past = ordinary
        .filter((e) => e.categoryId === categoryId && e.t.budgetMonth >= since && e.t.budgetMonth < month)
        .map((e) => -e.t.amount)
      const typical = past.length ? median(past) : null
      const spent = -t.amount
      const heavy =
        (envelope > 0 && spent >= envelope * LARGE_ENVELOPE_SHARE) ||
        (typical !== null && spent >= typical * LARGE_MEDIAN_FACTOR) ||
        (envelope === 0 && typical === null && spent >= LARGE_ALONE)
      return heavy ? [{ kind: 'large' as const, key: `large:${t.id}`, transactionId: t.id, categoryId, envelope, median: typical }] : []
    })

  const months = [...new Set(transactions.map((t) => t.budgetMonth))].sort()
  const averages = categoryAverages(transactions, month, months, settings, exceptionalIds, DRIFT_MONTHS)
  // Une dépense déjà signalée (grosse ou récurrente) ne fait pas, en plus, une catégorie en hausse.
  const signalledIds = new Set([...large.map((c) => (c.kind === 'large' ? c.transactionId : '')), ...recurringIds])
  const drift: ReviewCandidate[] = computeBase(transactions, month, settings, exceptionalIds).categories.flatMap((c) => {
    const signalled = c.transactions.filter((t) => signalledIds.has(t.id)).reduce((sum, t) => sum - t.amount, 0)
    const actual = c.actual - (c.exceptional ?? 0) - signalled
    const average = averages.get(c.id) ?? 0
    if (average <= 0 || actual < average * DRIFT_FACTOR || actual - average < DRIFT_MIN) return []
    return [
      {
        kind: 'drift' as const,
        key: `drift:${month}:${c.id}`,
        categoryId: c.id,
        transactionIds: c.transactions.filter((t) => !exceptionalIds.has(t.id) && !signalledIds.has(t.id)).map((t) => t.id),
        actual,
        average,
      },
    ]
  })

  return [...large, ...recurring, ...drift].filter((c) => !dismissed.has(c.key))
}

export const REVIEW_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      ref: { type: 'STRING' },
      decision: { type: 'STRING', enum: ['lisser', 'exceptionnelle', 'ligne', 'rien'] },
      mois: { type: 'INTEGER' },
      nom: { type: 'STRING' },
      raison: { type: 'STRING' },
    },
    required: ['ref', 'decision', 'raison'],
  },
}

/** Consigne de la revue ; les données du budget (`budgetData`) la suivent dans la demande. */
export const REVIEW_SYSTEM = `Tu relis le budget d'un mois avec son utilisateur, un particulier français. L'application a repéré quelques points ; pour chacun, renvoie son "ref", une "decision" et une "raison".

- "grosse dépense" : "lisser" avec "mois" pour un achat durable, qui sert bien au-delà du mois (ordinateur, téléphone, électroménager, meuble, vélo) : "mois" est sa durée d'usage raisonnable, de ${SMOOTH_MIN} à ${SMOOTH_MAX}. "exceptionnelle" pour ce qui est vraiment rare et hors du train de vie (caution ou dépôt de garantie, frais de déménagement, acompte d'un achat immobilier, gros frais médicaux). "rien" pour une dépense qui fait partie de la vie courante, même chère (gros plein de courses, restaurant, vacances habituelles), ou si rien ne permet de juger.
- "dépense récurrente" : "ligne" avec "nom" (nom court de la ligne prévue, comme « Spotify » ou « Navigo ») pour un abonnement ou une charge fixe qui reviendra chaque mois ; "rien" pour des achats répétés par habitude.
- "catégorie en hausse" : toujours "rien" ; "raison" dit ce qui explique la hausse d'après les opérations du mois (les dépenses en cause, ce qui sort de l'ordinaire).

Dans le doute, "rien". "raison" : une phrase courte et précise en français, sans tutoyer ni vouvoyer (« MacBook Air : ordinateur portable, utilisé plusieurs années », « Trois restaurants à plus de 60 € en vacances à Lyon »).`

const euros = (cents: number) => Math.round(cents) / 100

/** Points du mois au format de la demande ; le modèle ne voit que des références courtes. */
export function buildReviewPrompt(candidates: ReviewCandidate[], transactions: Transaction[], settings: Settings, data: string): string {
  const byId = new Map(transactions.map((t) => [t.id, t]))
  const name = (id: string) => settings.categories.find((c) => c.id === id)?.name ?? id
  const rows = candidates.map((c, i) => {
    const ref = `p${i}`
    if (c.kind === 'large') {
      const t = byId.get(c.transactionId)!
      return {
        ref,
        type: 'grosse dépense',
        libelle: t.label,
        ...(t.customLabel ? { nom: t.customLabel } : {}),
        ...(t.description ? { description: t.description } : {}),
        ...(t.rawLabel !== t.label ? { brut: t.rawLabel } : {}),
        date: t.date,
        montant: euros(t.amount),
        categorie: name(c.categoryId),
        ...(c.envelope > 0 ? { enveloppe_mensuelle: euros(c.envelope) } : {}),
        ...(c.median !== null ? { depense_habituelle: euros(c.median) } : {}),
      }
    }
    if (c.kind === 'recurring') {
      return { ref, type: 'dépense récurrente', libelle: c.label, categorie: name(c.categoryId), mois: c.months, montant_habituel: euros(c.amount) }
    }
    return { ref, type: 'catégorie en hausse', categorie: name(c.categoryId), ce_mois: euros(c.actual), moyenne: euros(c.average) }
  })
  return `${data}\n\nPoints à revoir :\n${JSON.stringify(rows)}`
}

interface RawProposal {
  ref?: string
  decision?: string
  mois?: number
  nom?: string
  raison?: string
}

/**
 * Lit la réponse de Gemini : une proposition par point qu'il a jugé, et seulement les décisions
 * que le point admet (lisser ou rendre exceptionnelle une grosse dépense, créer la ligne d'une
 * dépense récurrente) ; une décision qui ne convient pas devient « rien ».
 */
export function parseReview(raw: unknown, candidates: ReviewCandidate[]): ReviewProposal[] {
  const seen = new Set<number>()
  const proposals: ReviewProposal[] = []
  for (const item of Array.isArray(raw) ? (raw as RawProposal[]) : []) {
    const index = Number(/^p(\d+)$/.exec(item?.ref ?? '')?.[1])
    const candidate = candidates[index]
    if (!candidate || seen.has(index)) continue
    seen.add(index)
    const reason = String(item.raison ?? '').trim()
    const none: ReviewProposal = { key: candidate.key, decision: 'none', reason }
    const months = Math.round(Number(item.mois))
    const name = String(item.nom ?? '').trim().slice(0, 40)
    if (candidate.kind === 'large' && item.decision === 'lisser' && months >= SMOOTH_MIN && months <= SMOOTH_MAX) {
      proposals.push({ key: candidate.key, decision: 'smooth', months, reason })
    } else if (candidate.kind === 'large' && item.decision === 'exceptionnelle') {
      proposals.push({ key: candidate.key, decision: 'exceptional', reason })
    } else if (candidate.kind === 'recurring' && item.decision === 'ligne' && name) {
      proposals.push({ key: candidate.key, decision: 'line', name, reason })
    } else {
      proposals.push(none)
    }
  }
  return proposals
}
