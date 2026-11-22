import type { Transaction, TxKind } from '../types'
import { DEFAULT_MERCHANT_KINDS, type Merchant, MERCHANTS } from './catalog'
import { tokenizeMerchant } from './normalize'

export type MerchantInput = Pick<Transaction, 'label'> & Partial<Pick<Transaction, 'rawLabel' | 'kind'>>

interface PhraseEntry {
  tokens: string[]
  merchant: Merchant
}

const phraseIndex = new Map<string, PhraseEntry[]>()
const wordIndex = new Map<string, Merchant>()

for (const merchant of MERCHANTS) {
  for (const alias of merchant.aliases) {
    const tokens = alias.split(' ')
    if (tokens.length > 1) {
      const first = tokens[0]
      const list = phraseIndex.get(first) ?? []
      list.push({ tokens, merchant })
      phraseIndex.set(first, list)
    } else if (tokens.length === 1 && tokens[0]) {
      wordIndex.set(tokens[0], merchant)
    }
  }
}

for (const list of phraseIndex.values()) {
  list.sort((a, b) => b.tokens.length - a.tokens.length)
}

function allowsKind(merchant: Merchant, kind: TxKind | undefined): boolean {
  if (kind === undefined) return true
  return (merchant.kinds ?? DEFAULT_MERCHANT_KINDS).includes(kind)
}

function matchPhrase(tokens: string[], kind: TxKind | undefined): { merchant: Merchant; length: number } | undefined {
  let best: { merchant: Merchant; length: number } | undefined
  for (let i = 0; i < tokens.length; i++) {
    const candidates = phraseIndex.get(tokens[i])
    if (!candidates) continue
    for (const entry of candidates) {
      const len = entry.tokens.length
      if (best && len <= best.length) break
      if (i + len > tokens.length) continue
      if (!allowsKind(entry.merchant, kind)) continue
      let ok = true
      for (let j = 1; j < len; j++) {
        if (tokens[i + j] !== entry.tokens[j]) {
          ok = false
          break
        }
      }
      if (ok) {
        best = { merchant: entry.merchant, length: len }
        break
      }
    }
  }
  return best
}

function matchWord(tokens: string[], kind: TxKind | undefined): Merchant | undefined {
  for (const token of tokens) {
    const merchant = wordIndex.get(token)
    if (merchant && allowsKind(merchant, kind)) return merchant
  }
  return undefined
}

const MAX_CACHE = 4096
const cache = new Map<string, Merchant | null>()

function resolveMerchant(t: MerchantInput): Merchant | undefined {
  const sources: string[][] = []
  const labelTokens = tokenizeMerchant(t.label)
  if (labelTokens.length > 0) sources.push(labelTokens)
  if (t.rawLabel && t.rawLabel !== t.label) {
    const rawTokens = tokenizeMerchant(t.rawLabel)
    if (rawTokens.length > 0) sources.push(rawTokens)
  }
  if (sources.length === 0) return undefined

  // 1. Expressions multi-mots (PHRASE) d'abord, la plus longue l'emporte.
  let bestPhrase: { merchant: Merchant; length: number } | undefined
  for (const tokens of sources) {
    const found = matchPhrase(tokens, t.kind)
    if (found && (!bestPhrase || found.length > bestPhrase.length)) bestPhrase = found
  }
  if (bestPhrase) return bestPhrase.merchant

  // 2. Mots seuls (WORD) ensuite, à frontières de mots strictes.
  for (const tokens of sources) {
    const found = matchWord(tokens, t.kind)
    if (found) return found
  }
  return undefined
}

/**
 * Reconnaît l'enseigne d'une opération dans le catalogue intégré (PHRASE avant WORD,
 * frontières de mots strictes, filtré par `kind`, mis en cache borné).
 */
export function matchMerchant(t: MerchantInput): Merchant | undefined {
  const key = `${t.kind ?? ''}|${t.label}|${t.rawLabel ?? ''}`
  const cached = cache.get(key)
  if (cached !== undefined) return cached ?? undefined
  const found = resolveMerchant(t)
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, found ?? null)
  return found
}
