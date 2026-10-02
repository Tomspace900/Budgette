import { BOURSO_INTERNAL_PARENTS } from './parsers/bourso'
import { TR_INTERNAL_TYPES } from './parsers/tradeRepublic'
import type { Flow, Transaction } from './types'

/** Écart maximal entre l'émission d'un virement et sa réception sur un autre de mes comptes. */
const PAIRING_WINDOW_DAYS = 3

/**
 * Requalifie les flux à partir de l'ensemble des opérations connues :
 * - tout mouvement du Livret A retrouve son miroir sur le compte courant, même quand
 *   Bourso le range ailleurs (« Loyer septembre » classé en revenu immobilier) ;
 * - un virement reçu chez Trade Republic depuis un de mes IBAN connus (BoursoBank, Caisse
 *   d'Épargne) est interne ;
 * - un virement à mon nom est « self », puis interne s'il retrouve son miroir sur un autre de
 *   mes comptes (Trade Republic, ou BoursoBank ↔ Caisse d'Épargne).
 * Fonction pure et idempotente, relancée à chaque import.
 */
export function reconcile(transactions: Transaction[]): Transaction[] {
  const ownNumbers = new Set(
    transactions.flatMap((t) => (t.accountNumber ? [t.accountNumber] : [])),
  )
  const fromOwnAccount = (t: Transaction) =>
    t.counterpartyIban !== undefined &&
    [...ownNumbers].some((n) => t.counterpartyIban!.includes(n))

  // Mes noms, tels que Trade Republic les reçoit de mes autres banques.
  const ownerNames = new Set(
    transactions.filter(fromOwnAccount).map((t) => nameKey(t.counterpartyName ?? '')),
  )
  ownerNames.delete('')

  const result = transactions.map((t): Transaction => {
    const { pairedWith: _, ...rest } = t
    return { ...rest, flow: baseFlow(t, fromOwnAccount(t), ownerNames) }
  })

  const used = new Set<string>()
  for (const t of result) {
    if (t.account !== 'livretA') continue
    const mirror = result.find(
      (m) =>
        m.account === 'bourso' &&
        !used.has(m.id) &&
        m.amount === -t.amount &&
        m.bookedOn === t.bookedOn &&
        m.kind === 'transfer',
    )
    if (!mirror) continue
    used.add(mirror.id)
    mirror.flow = 'internal'
    mirror.pairedWith = t.id
    t.pairedWith = mirror.id
  }

  // Réceptions possibles : virement reçu chez TR depuis un IBAN connu, ou à mon nom ailleurs.
  const inbound = result.filter(
    (t) =>
      t.kind === 'transfer' &&
      t.amount > 0 &&
      (t.flow === 'self' || (t.account === 'tr' && t.flow === 'internal')),
  )
  for (const t of result) {
    if (t.flow !== 'self' || t.amount >= 0) continue
    const mirror = inbound.find(
      (m) =>
        !used.has(m.id) &&
        m.account !== t.account &&
        m.amount === -t.amount &&
        Math.abs(daysBetween(m.date, t.bookedOn)) <= PAIRING_WINDOW_DAYS,
    )
    if (!mirror) continue
    used.add(mirror.id)
    t.flow = 'internal'
    t.pairedWith = mirror.id
    mirror.flow = 'internal'
    mirror.pairedWith = t.id
  }
  return result
}

function baseFlow(t: Transaction, fromOwnAccount: boolean, ownerNames: Set<string>): Flow {
  if (t.account === 'tr' || t.account === 'pea') {
    if (TR_INTERNAL_TYPES.includes(t.bankType ?? '')) return 'internal'
    return t.kind === 'transfer' && fromOwnAccount ? 'internal' : 'external'
  }
  if (BOURSO_INTERNAL_PARENTS.includes(t.bankParentCategory ?? '')) return 'internal'
  if (t.kind === 'transfer' && ownerNames.has(nameKey(t.label))) return 'self'
  return 'external'
}

/** « DUPONT Camille » et « M CAMILLE DUPONT » → « camille dupont » */
function nameKey(name: string): string {
  return name
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 1 && w !== 'mme' && w !== 'mr')
    .sort()
    .join(' ')
}

function daysBetween(a: string, b: string): number {
  return (Date.parse(a) - Date.parse(b)) / 86_400_000
}
