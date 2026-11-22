import type { Transaction } from '../types'

/** Préfixes bancaires français en tête de libellé (CB, CARTE, PRLV SEPA, VIR SEPA…). */
const BANK_PREFIX =
  /^(?:(?:paiement|achat)\s+(?:par\s+)?(?:carte|cb)|(?:prelevement|prlv)(?:\s+sepa)?|virement(?:\s+sepa|\s+inst(?:antane)?)?|vir(?:\s+sepa|\s+inst)?|retrait(?:\s+dab)?|ret\s+dab|carte|cb)\b[\s*:-]*/i

/** Préfixes d'intermédiaires de paiement, retirés uniquement lorsqu'ils sont suivis d'un texte. */
const INTERMEDIARY_PREFIX =
  /^(?:(?:paypal|sumup|i?zettle|stripe|pluxee|swile|edenred|lydia|sq)\s*\*+\s*|(?:apple\s+pay|google\s+pay)\s+)(?=[a-z0-9])/i

/** Numéro de carte masqué (`CB*1234`, `CB *1234`, `CARTE *1234`). */
const MASKED_CARD = /\b(?:cb|carte)\s*\*+\s*\d+\b/gi

/** Référence de facture bancaire (`FACT 041026`, `FACTURE 20260910`). */
const FACT_REF = /\bfact(?:ure)?\s+\d{4,8}\b/gi

/** Dates numériques (`04/10/26`, `04/10/2026`, `04/10`, `04.10.26`). */
const BANK_DATE = /\b\d{2}[/.-]\d{2}(?:[/.-]\d{2,4})?\b/g

/** Longs identifiants purement numériques (terminaux, références d'autorisation). */
const LONG_DIGITS = /\b\d{5,}\b/g

/** Minuscules, sans accents (NFD). */
function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

/** Retire les préfixes bancaires et dates/références bruitées. */
function stripBankingNoise(text: string): string {
  let cleaned = text.replace(MASKED_CARD, ' ').replace(FACT_REF, ' ').replace(BANK_DATE, ' ').trim()
  // Plusieurs préfixes peuvent se succéder (« PAIEMENT CB 04/10/26 … »).
  for (let i = 0; i < 3; i++) {
    const next = cleaned.replace(BANK_PREFIX, '').trim()
    if (next === cleaned) break
    cleaned = next
  }
  return cleaned
}

/** Retire les préfixes d'intermédiaires uniquement s'ils sont suivis d'un autre texte. */
function stripIntermediaryPrefix(text: string): string {
  let cleaned = text.trim()
  for (let i = 0; i < 2; i++) {
    const next = cleaned.replace(INTERMEDIARY_PREFIX, '').trim()
    if (next === cleaned) break
    cleaned = next
  }
  return cleaned
}

/**
 * Découpe un libellé bancaire en jetons alphanumériques normalisés (sans accents, minuscules,
 * sans bruit bancaire ni préfixes d'intermédiaires suivis d'un marchand).
 */
export function tokenizeMerchant(raw: string): string[] {
  const ascii = stripAccents(raw)
  const withoutNoise = stripBankingNoise(ascii)
  const withoutIntermediary = stripIntermediaryPrefix(withoutNoise)
  const withoutRefs = withoutIntermediary.replace(LONG_DIGITS, ' ')
  return withoutRefs.match(/[a-z0-9]+/g) ?? []
}

/**
 * Normalise un libellé bancaire pour la reconnaissance d'enseigne : minuscules sans accents,
 * bruit bancaire FR et préfixes d'intermédiaires retirés, jetons alphanumériques séparés par un espace.
 */
export function normalizeMerchantText(raw: string): string {
  return tokenizeMerchant(raw).join(' ')
}

/** Jetons purement bruités dans un libellé de relevé (exclus des propositions de règle). */
const RULE_NOISE = new Set([
  'cb',
  'carte',
  'prlv',
  'prelevement',
  'sepa',
  'vir',
  'virement',
  'inst',
  'fact',
  'facture',
  'paiement',
  'achat',
  'retrait',
  'dab',
])

/**
 * Extrait les jetons cliquables d'une opération pour construire une règle « libellé contient ».
 * Conserve la casse d'origine du libellé afin qu'une plage contiguë corresponde directement au relevé.
 */
export function extractRuleTokens(t: Pick<Transaction, 'label' | 'rawLabel'>): string[] {
  const source = t.label.trim() || t.rawLabel.trim()
  if (!source) return []
  const cleaned = stripIntermediaryPrefix(stripBankingNoise(source))
  const rawTokens = cleaned.split(/\s+/).filter(Boolean)
  const kept = rawTokens.filter((token) => {
    const norm = stripAccents(token).replace(/[^a-z0-9]/g, '')
    if (!norm) return false
    if (RULE_NOISE.has(norm)) return false
    if (/^\d{4,}$/.test(norm)) return false
    return true
  })
  if (kept.length > 0) return kept
  return source.split(/\s+/).filter(Boolean)
}
