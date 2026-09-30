import { BOURSO_INTERNAL_PARENTS } from './parsers/bourso'
import { TR_INTERNAL_TYPES } from './parsers/tradeRepublic'
import type { Flow, Transaction } from './types'

/** Écart maximal entre l'émission chez Bourso et la réception chez Trade Republic. */
const PAIRING_WINDOW_DAYS = 3

/**
 * Requalifie les flux à partir de l'ensemble des opérations connues :
 * - tout mouvement du Livret A retrouve son miroir sur le compte courant, même quand
 *   Bourso le range ailleurs (« Loyer septembre » classé en revenu immobilier) ;
 * - un virement reçu chez Trade Republic depuis un IBAN BoursoBank connu est interne ;
 * - un virement Bourso à mon nom est « self », puis interne s'il retrouve son miroir chez TR.
 * Fonction pure et idempotente, relancée à chaque import.
 */
export function reconcile(transactions: Transaction[]): Transaction[] {
  const boursoNumbers = new Set(
    transactions.flatMap((t) => (t.accountNumber ? [t.accountNumber] : [])),
  )
  const fromBourso = (t: Transaction) =>
    t.counterpartyIban !== undefined &&
    [...boursoNumbers].some((n) => t.counterpartyIban!.includes(n))

  // Mes noms, tels que Trade Republic les reçoit de BoursoBank.
  const ownerNames = new Set(
    transactions.filter(fromBourso).map((t) => nameKey(t.counterpartyName ?? '')),
  )
  ownerNames.delete('')

  const result = transactions.map((t): Transaction => {
    const { pairedWith: _, ...rest } = t
    return { ...rest, flow: baseFlow(t, fromBourso(t), ownerNames) }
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

  const trInbound = result.filter(
    (t) => t.account === 'tr' && t.kind === 'transfer' && t.flow === 'internal' && t.amount > 0,
  )
  for (const t of result) {
    if (t.flow !== 'self' || t.amount >= 0) continue
    const mirror = trInbound.find(
      (m) =>
        !used.has(m.id) &&
        m.amount === -t.amount &&
        Math.abs(daysBetween(m.date, t.bookedOn)) <= PAIRING_WINDOW_DAYS,
    )
    if (!mirror) continue
    used.add(mirror.id)
    t.flow = 'internal'
    t.pairedWith = mirror.id
    mirror.pairedWith = t.id
  }
  return result
}

function baseFlow(t: Transaction, fromBourso: boolean, ownerNames: Set<string>): Flow {
  if (t.account === 'tr' || t.account === 'pea') {
    if (TR_INTERNAL_TYPES.includes(t.bankType ?? '')) return 'internal'
    return t.kind === 'transfer' && fromBourso ? 'internal' : 'external'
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
