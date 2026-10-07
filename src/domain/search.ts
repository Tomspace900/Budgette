import { accountOf } from './accounts'
import { goalsOf, incomesOf, resolveCategory, type Settings } from './settings'
import type { Transaction } from './types'

/** Minuscules, sans accents : « Café » et « cafe » se valent. */
export function normalize(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
}

/** « 46,89 », « 46.89 » ou « 46 » → test sur un montant en centimes, sans tenir compte du signe. */
function amountMatcher(word: string): ((cents: number) => boolean) | null {
  if (!/^-?\d+([.,]\d{1,2})?$/.test(word)) return null
  const [units, decimals] = word.replace('-', '').split(/[.,]/)
  if (decimals === undefined) return (cents) => Math.floor(Math.abs(cents) / 100) === Number(units)
  const target = Number(units) * 100 + Number(decimals.padEnd(2, '0'))
  return (cents) => Math.abs(cents) === target
}

/**
 * Recherche d'opérations par libellé, catégorie, dépense prévue, compte ou montant.
 * Chaque mot saisi doit correspondre ; le résultat est trié de la plus récente à la plus ancienne.
 */
export function searchTransactions(
  transactions: Transaction[],
  settings: Settings,
  query: string,
): Transaction[] {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const categories = new Map(settings.categories.map((c) => [c.id, c.name]))
  // Toutes les lignes prévues : dépenses, revenus et objectifs d'épargne.
  const planned = new Map(
    [...settings.planned, ...incomesOf(settings), ...goalsOf(settings)].map((p) => [p.id, p.name] as const),
  )

  return transactions
    .filter((t) => {
      const resolution = resolveCategory(t, settings)
      const text = normalize(
        [
          t.label,
          t.customLabel,
          t.description,
          t.rawLabel,
          accountOf(t.account, settings.accounts).name,
          categories.get(resolution.categoryId),
          resolution.plannedId ? planned.get(resolution.plannedId) : '',
        ].join(' '),
      )
      return words.every((word) => amountMatcher(word)?.(t.amount) || text.includes(word))
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.amount - b.amount)
}
