import { KIND_LABEL } from '../accounts'
import { resolveCategory, type Settings } from '../settings'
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
Indices : le libellé et le libellé brut, la catégorie où l'utilisateur l'a classée, la catégorie que la banque donne ("banque"), le code marchand ("mcc"), le type d'opération, le montant et la date.
${NAMING_RULES}`

/**
 * Opérations du mois à nommer : celles qui n'ont encore ni libellé choisi ni description, hors
 * virements entre mes comptes.
 */
export function namingCandidates(transactions: Transaction[], month: string): Transaction[] {
  return transactions.filter((t) => t.budgetMonth === month && t.flow !== 'internal' && !t.customLabel && !t.description)
}

/** Le modèle ne voit que des références courtes, jamais les identifiants internes des opérations. */
export function buildNamingPrompt(candidates: Transaction[], settings: Settings): string {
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
      ...(bank ? { banque: bank } : {}),
      ...(t.mcc ? { mcc: t.mcc } : {}),
      ...(t.note && t.note !== t.label ? { description_bancaire: t.note } : {}),
    }
  })
  return `Opérations à nommer :\n${JSON.stringify(rows)}`
}

/** Lit la réponse de Gemini : une proposition par opération pour laquelle il apporte quelque chose. */
export function parseNaming(raw: unknown, candidates: Transaction[]): NamingSuggestion[] {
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
  return found
}
