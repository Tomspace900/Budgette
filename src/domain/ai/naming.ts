import { KIND_LABEL } from '../accounts'
import { smoothingOf } from '../budget'
import { matchMerchant } from '../merchants'
import { envelopeAt, natureOf, plannedPoste, resolveCategory, type Settings } from '../settings'
import type { Transaction } from '../types'
import { NAMING_RULES, readNaming } from './classify'

/** Libellé lisible et description proposés pour une opération. */
export interface NamingSuggestion {
  transactionId: string
  label?: string
  description?: string
}

export const NAMING_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: { ref: { type: 'STRING' }, nom: { type: 'STRING' }, description: { type: 'STRING' } },
    required: ['ref', 'nom', 'description'],
  },
}

export const NAMING_SYSTEM = `Tu rends lisibles les opérations bancaires françaises d'un particulier. Pour chaque opération, renvoie son "ref", un "nom" et une "description".
Indices : la catégorie où l'utilisateur l'a classée et sa place dans le budget ("budget" : enveloppe, dépense prévue, revenu, épargne, lissée ou exceptionnelle), sûres puisqu'il les a vérifiées ; le libellé et le libellé brut, la catégorie que la banque donne ("banque"), le code marchand ("mcc"), le type d'opération, le montant et la date.
${NAMING_RULES}`

/**
 * Opérations à nommer : déjà classées (leur catégorie et leur place dans le budget aident à les
 * décrire), sans libellé choisi ni description, hors virements entre mes comptes, et que Gemini
 * n'a pas encore regardées (`looked`). Celles qui restent à classer le seront d'abord : le
 * classement les nomme en même temps.
 */
export function namingCandidates(
  transactions: Transaction[],
  settings: Settings,
  looked: ReadonlySet<string> = new Set(),
): Transaction[] {
  return transactions.filter(
    (t) =>
      t.flow !== 'internal' &&
      !t.customLabel &&
      !t.description &&
      !looked.has(t.id) &&
      !matchMerchant(t) &&
      resolveCategory(t, settings).source !== 'default',
  )
}

/** Place d'une opération dans le budget, telle que le modèle la lit. */
function placement(t: Transaction, settings: Settings, exceptionalIds: ReadonlySet<string>): string {
  const { categoryId, plannedId } = resolveCategory(t, settings)
  const nature = natureOf(categoryId, settings)
  const poste = plannedPoste(plannedId, settings)
  if (nature === 'income') return poste?.kind === 'income' ? `revenu prévu ${poste.name}` : 'autre revenu'
  if (nature === 'savings') return poste?.kind === 'goal' ? `objectif d'épargne ${poste.name}` : 'épargne'
  if (exceptionalIds.has(t.id)) return 'exceptionnelle, hors budget'
  const envelope = envelopeAt(categoryId, settings, t.budgetMonth)
  const where = poste?.kind === 'planned' ? `dépense prévue ${poste.name}` : `enveloppe ${envelope?.name ?? ''}`.trim()
  const months = smoothingOf(t, settings)
  return months ? `${where}, lissée sur ${months} mois` : where
}

/** Le modèle ne voit que des références courtes, jamais les identifiants internes des opérations. */
export function buildNamingPrompt(candidates: Transaction[], settings: Settings, exceptionalIds: ReadonlySet<string> = new Set()): string {
  const names = new Map(settings.categories.map((c) => [c.id, c.name]))
  const rows = candidates.map((t, i) => {
    const bank = [t.bankParentCategory, t.bankCategory].filter(Boolean).join(' > ')
    return {
      ref: `o${i}`,
      libelle: t.label,
      ...(t.rawLabel !== t.label ? { brut: t.rawLabel } : {}),
      type: KIND_LABEL[t.kind],
      montant: t.amount / 100,
      date: t.date,
      categorie: names.get(resolveCategory(t, settings).categoryId) ?? '',
      budget: placement(t, settings, exceptionalIds),
      ...(bank ? { banque: bank } : {}),
      ...(t.mcc ? { mcc: t.mcc } : {}),
      ...(t.note && t.note !== t.label ? { description_bancaire: t.note } : {}),
    }
  })
  return `Opérations à nommer :\n${JSON.stringify(rows)}`
}

/**
 * Lit la réponse de Gemini : une proposition par opération pour laquelle il apporte quelque chose,
 * et toutes celles auxquelles il a répondu, même sans rien changer. Une opération oubliée n'est
 * pas regardée : elle sera redemandée.
 */
export function parseNaming(raw: unknown, candidates: Transaction[]): { suggestions: NamingSuggestion[]; answered: string[] } {
  const seen = new Set<number>()
  const found: NamingSuggestion[] = []
  for (const item of Array.isArray(raw) ? (raw as { ref?: string; nom?: string; description?: string }[]) : []) {
    const index = Number(/^o(\d+)$/.exec(item?.ref ?? '')?.[1])
    const t = candidates[index]
    if (!t || seen.has(index)) continue
    seen.add(index)
    const naming = readNaming(item, t)
    if (naming.label || naming.description) found.push({ transactionId: t.id, ...naming })
  }
  return { suggestions: found, answered: [...seen].map((i) => candidates[i].id) }
}
