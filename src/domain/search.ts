import { accountOf } from './accounts'
import { matchMerchant } from './merchants'
import { goalsOf, incomesOf, resolveCategory, type Settings } from './settings'
import type { Transaction } from './types'

/** Minuscules, sans accents : « Café » et « cafe » se valent. */
export function normalize(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
}

/** Montant cherché, en centimes et en valeur absolue, bornes incluses. */
export interface AmountTerm {
  /** Le mot saisi, qui peut aussi se lire dans le texte de l'opération (« 46 », « 7-11 »). */
  word: string
  min: number
  max: number
}

/** Requête analysée : chaque partie doit correspondre, sauf les périodes, dont une suffit. */
export interface ParsedQuery {
  /** Mots cherchés dans le texte de l'opération. */
  words: string[]
  amounts: AmountTerm[]
  /** Sens cherché (« débits », « crédit », « revenus »…) ; le mot peut aussi se lire dans le texte. */
  signs: { word: string; sign: 'debit' | 'credit' }[]
  /** Mois budgétaires (« 2026-03 ») ou années (« 2026 »). */
  periods: string[]
  /** Débuts de mot cherchés dans la catégorie ou la ligne du budget (`cat:`). */
  categories: string[]
  /** Débuts de mot cherchés dans le nom du compte (`compte:`). */
  accounts: string[]
}

const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre']
const SIGNS = new Map<string, 'debit' | 'credit'>([
  ...['debit', 'debits', 'depense', 'depenses'].map((w) => [w, 'debit'] as const),
  ...['credit', 'credits', 'entree', 'entrees', 'revenu', 'revenus'].map((w) => [w, 'credit'] as const),
])
const YEAR = /^(19|20)\d\d$/
const NUMBER = String.raw`\d+(?:[.,]\d{1,2})?`
const PLAIN = new RegExp(`^-?(${NUMBER})$`)
const COMPARISON = new RegExp(`^([<>]=?)(${NUMBER})$`)
const RANGE = new RegExp(`^(${NUMBER})(?:-|\\.\\.)(${NUMBER})$`)

/** « 46,89 » → 4689, « 46,8 » → 4680, « 46 » → 4600. */
function cents(text: string): number {
  const [units, decimals = ''] = text.split(/[.,]/)
  return Number(units) * 100 + Number(decimals.padEnd(2, '0'))
}

/**
 * « 46,89 » exact, « 46 » en euros entiers (signe ignoré), « >46 », « >=46 », « <46 », « <=46 »,
 * « 46-100 » ou « 46..100 » bornes incluses.
 */
function amountRange(word: string): Omit<AmountTerm, 'word'> | null {
  const plain = PLAIN.exec(word)
  if (plain) {
    const value = cents(plain[1])
    return /[.,]/.test(plain[1]) ? { min: value, max: value } : { min: value, max: value + 99 }
  }
  const comparison = COMPARISON.exec(word)
  if (comparison) {
    const value = cents(comparison[2])
    if (comparison[1] === '>') return { min: value + 1, max: Infinity }
    if (comparison[1] === '>=') return { min: value, max: Infinity }
    if (comparison[1] === '<') return { min: 0, max: value - 1 }
    return { min: 0, max: value }
  }
  const range = RANGE.exec(word)
  if (range) {
    const [a, b] = [cents(range[1]), cents(range[2])]
    return { min: Math.min(a, b), max: Math.max(a, b) }
  }
  return null
}

/** Le dernier mois de ce numéro écoulé, `latestMonth` compris. */
function recentMonth(month: number, latestMonth: string): string {
  const [year, current] = latestMonth.split('-').map(Number)
  return `${month <= current ? year : year - 1}-${String(month).padStart(2, '0')}`
}

/**
 * Analyse une requête : montants, débits ou crédits, périodes, `cat:` et `compte:`, le reste en
 * mots. Ce qui ne se lit pas comme une condition reste un mot cherché dans le texte.
 * `latestMonth` (« 2026-10 ») situe un mois donné sans année ; par défaut, le mois en cours.
 */
export function parseQuery(query: string, latestMonth = new Date().toISOString().slice(0, 7)): ParsedQuery {
  const tokens = normalize(query)
    // « > 46 », « 46 - 100 », « 46 .. 100 » : les espaces autour des opérateurs ne comptent pas.
    .replace(/([<>]=?)\s+(?=\d)/g, '$1')
    .replace(/(\d)\s*(-|\.\.)\s*(?=\d)/g, '$1$2')
    .split(/\s+/)
    .filter(Boolean)
  const parsed: ParsedQuery = { words: [], amounts: [], signs: [], periods: [], categories: [], accounts: [] }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    const next = tokens[i + 1]
    if (token === 'en' && next !== undefined) {
      if (YEAR.test(next)) {
        parsed.periods.push(next)
        i++
        continue
      }
      // « en mars » : « en » ne compte pas.
      if (MONTHS.includes(next)) continue
    }
    const month = MONTHS.indexOf(token)
    if (month >= 0) {
      if (next !== undefined && YEAR.test(next)) {
        parsed.periods.push(`${next}-${String(month + 1).padStart(2, '0')}`)
        i++
      } else parsed.periods.push(recentMonth(month + 1, latestMonth))
      continue
    }
    const iso = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(token)
    if (iso && YEAR.test(iso[1])) {
      parsed.periods.push(token)
      continue
    }
    const sign = SIGNS.get(token)
    if (sign) {
      parsed.signs.push({ word: token, sign })
      continue
    }
    const field = /^(cat|categorie|compte):([\p{L}\p{N}].*)$/u.exec(token)
    if (field) {
      const list = field[1] === 'compte' ? parsed.accounts : parsed.categories
      list.push(field[2])
      continue
    }
    const range = amountRange(token)
    if (range) parsed.amounts.push({ word: token, ...range })
    else parsed.words.push(token)
  }
  return parsed
}

/** Les mots d'un texte qui se cherchent tels quels, sans un « mars » ou un « 2 » qui filtreraient. */
export function textWords(text: string): string {
  return text
    .split(/\s+/)
    .filter((word) => parseQuery(word).words.length > 0)
    .join(' ')
}

const isEmpty = (q: ParsedQuery) =>
  !q.words.length && !q.amounts.length && !q.signs.length && !q.periods.length && !q.categories.length && !q.accounts.length

/** Mots séparés par des espaces, précédés d'une espace : « Restos & sorties » → « restos sorties ». */
const spaced = (text: string) => ` ${normalize(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`

/** Un des mots de `name` commence par `value` : « cat:resto » trouve « Restos et sorties ». */
const startsWord = (name: string | undefined, value: string) => name !== undefined && spaced(name).includes(spaced(value))

/**
 * Recherche d'opérations par libellé, catégorie, dépense prévue, compte, montant ou période
 * (voir `parseQuery`). Le résultat est trié de la plus récente à la plus ancienne.
 */
export function searchTransactions(
  transactions: Transaction[],
  settings: Settings,
  query: string,
): Transaction[] {
  const latestMonth = transactions.reduce(
    (max, t) => (t.budgetMonth > max ? t.budgetMonth : max),
    new Date().toISOString().slice(0, 7),
  )
  const q = parseQuery(query, latestMonth)
  if (isEmpty(q)) return []
  const categories = new Map(settings.categories.map((c) => [c.id, c.name]))
  // Toutes les lignes prévues : dépenses, revenus et objectifs d'épargne.
  const planned = new Map(
    [...settings.planned, ...incomesOf(settings), ...goalsOf(settings)].map((p) => [p.id, p.name] as const),
  )

  return transactions
    .filter((t) => {
      if (q.periods.length && !q.periods.some((p) => t.budgetMonth.startsWith(p))) return false
      const account = accountOf(t.account, settings.accounts).name
      if (!q.accounts.every((value) => startsWord(account, value))) return false
      const resolution = resolveCategory(t, settings)
      const category = categories.get(resolution.categoryId)
      const line = resolution.plannedId ? planned.get(resolution.plannedId) : undefined
      if (!q.categories.every((value) => startsWord(category, value) || startsWord(line, value))) return false
      const text = normalize(
        [t.label, t.customLabel, matchMerchant(t)?.name, t.description, t.rawLabel, account, category, line].join(' '),
      )
      const amount = Math.abs(t.amount)
      return (
        q.words.every((word) => text.includes(word)) &&
        // « crédit agricole » : le sens, ou le mot dans le texte.
        q.signs.every((s) => (s.sign === 'debit' ? t.amount < 0 : t.amount > 0) || text.includes(s.word)) &&
        q.amounts.every((a) => (amount >= a.min && amount <= a.max) || text.includes(a.word))
      )
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.amount - b.amount)
}
