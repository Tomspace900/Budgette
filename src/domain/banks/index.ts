import type { Account, AccountType } from '../accounts'
import type { Bank } from '../types'
import { boursobank } from './boursobank'
import { caisseEpargne } from './caisseEpargne'
import { tradeRepublic } from './tradeRepublic'
import type { BankAdapter } from './types'

export type { BankAdapter, DescribedTransaction } from './types'

/** Adaptateurs dédiés, dans l'ordre proposé par l'interface. */
export const BANK_ADAPTERS: readonly BankAdapter[] = [boursobank, tradeRepublic, caisseEpargne]

const ADAPTER_BY_ID = new Map<string, BankAdapter>(BANK_ADAPTERS.map((a) => [a.id, a]))

/** Types de comptes éligibles à Enable Banking par défaut pour une banque hors registre. */
const DEFAULT_CONNECTOR_TYPES: readonly AccountType[] = ['current', 'savings']

/** Palette de repli (`--cat-*`), choisie de façon déterministe par hash du slug. */
const FALLBACK_COLORS = [
  { dot: 'bg-(--cat-blue)', text: 'text-(color:--cat-blue)' },
  { dot: 'bg-(--cat-orange)', text: 'text-(color:--cat-orange)' },
  { dot: 'bg-(--cat-aqua)', text: 'text-(color:--cat-aqua)' },
  { dot: 'bg-(--cat-yellow)', text: 'text-(color:--cat-yellow)' },
  { dot: 'bg-(--cat-magenta)', text: 'text-(color:--cat-magenta)' },
  { dot: 'bg-(--cat-green)', text: 'text-(color:--cat-green)' },
  { dot: 'bg-(--cat-violet)', text: 'text-(color:--cat-violet)' },
  { dot: 'bg-(--cat-red)', text: 'text-(color:--cat-red)' },
] as const

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()

function hashSlug(slug: string): number {
  let hash = 2166136261
  for (let i = 0; i < slug.length; i++) {
    hash ^= slug.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function fallbackColor(bank: Bank) {
  return FALLBACK_COLORS[hashSlug(bank) % FALLBACK_COLORS.length]
}

export function getBankAdapter(bank: Bank): BankAdapter | undefined {
  return ADAPTER_BY_ID.get(bank)
}

/**
 * Identifiant de banque à partir d'un nom Enable Banking (ASPSP) : retourne l'identifiant d'un
 * adaptateur enregistré s'il le reconnaît, sinon un slug déterministe.
 */
export function bankSlugOf(aspspName: string): Bank {
  const folded = fold(aspspName)
  for (const adapter of BANK_ADAPTERS) {
    if (adapter.matchesAspsp?.(folded)) return adapter.id
  }
  return folded.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bank'
}

/** Nom affiché d'une banque : adaptateur enregistré, sinon nom mémorisé, sinon identifiant brut. */
export function bankDisplayName(bank: Bank, fallback?: string): string {
  const adapter = getBankAdapter(bank)
  if (adapter) return adapter.displayName
  const trimmed = fallback?.trim()
  return trimmed || bank
}

/** Classe Tailwind de la pastille couleur d'une banque (point sur une ligne d'opération). */
export function bankDotClass(bank: Bank): string {
  return getBankAdapter(bank)?.dotClass ?? fallbackColor(bank).dot
}

/** Classe Tailwind de couleur de texte d'une banque (icône d'un compte). */
export function bankTextClass(bank: Bank): string {
  return getBankAdapter(bank)?.textClass ?? fallbackColor(bank).text
}

/** Indique si la banque dispose d'un parseur de relevés CSV. */
export function supportsCsv(bank: Bank): boolean {
  return getBankAdapter(bank)?.csv !== undefined
}

/** Indique si un compte est éligible à la connexion bancaire Enable Banking. */
export function hasConnector(account: Pick<Account, 'bank' | 'type'>): boolean {
  const adapter = getBankAdapter(account.bank)
  const types = adapter ? (adapter.eb?.connectorTypes ?? []) : DEFAULT_CONNECTOR_TYPES
  return types.includes(account.type)
}

/** Indique si un `bankType` brut désigne toujours un mouvement interne pour cette banque. */
export function isInternalBankType(bank: Bank, bankType: string | undefined): boolean {
  if (!bankType) return false
  return getBankAdapter(bank)?.internalBankTypes?.includes(bankType) ?? false
}
