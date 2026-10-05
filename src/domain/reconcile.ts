import { type Account, accountOf } from './accounts'
import { BOURSO_INTERNAL_PARENTS } from './parsers/bourso'
import { TR_INTERNAL_TYPES } from './parsers/tradeRepublic'
import type { Bank, Flow, Transaction } from './types'

/** Écart maximal entre l'émission d'un virement et sa réception sur un autre de mes comptes. */
const PAIRING_WINDOW_DAYS = 3

/**
 * Requalifie les flux à partir de l'ensemble des opérations connues, de mes noms et de mes comptes
 * (Réglages) :
 * - tout mouvement d'un livret retrouve son miroir sur un compte courant de la même banque, le
 *   même jour, même quand la banque le range ailleurs (« Loyer septembre » classé en revenu
 *   immobilier) ; à défaut, il est prouvé à moi pour l'appariement ci-dessous : un livret
 *   n'échange qu'avec un compte de son titulaire ;
 * - un virement depuis ou vers un de mes IBAN connus (Trade Republic les donne) est interne ;
 * - un virement dont le libellé porte un de mes noms est interne, miroir retrouvé ou non : tous
 *   mes comptes sont suivis, et le montant varie parfois d'un côté à l'autre (virement arrondi
 *   pour couvrir des prélèvements) ;
 * - un virement retrouve son miroir (montant opposé, autre compte, 3 jours d'écart au plus) dès
 *   qu'un des deux côtés est prouvé à moi (mon nom, l'IBAN, un livret, ou « Mouvements internes »
 *   chez Bourso) : les deux deviennent internes, sauf le côté livret, qui reste de l'épargne.
 * Fonction pure et idempotente, appliquée à chaque lecture des opérations (`convex/flows.ts`) :
 * les flux enregistrés à l'import ne comptent pas.
 */
export function reconcile(
  transactions: Transaction[],
  ownerNames: string[] = [],
  accounts: Account[] = [],
): Transaction[] {
  const account = (t: Transaction) => accountOf(t.account, accounts)
  const ownNumbers = new Set(
    transactions.flatMap((t) => (t.accountNumber ? [t.accountNumber] : [])),
  )
  const fromOwnAccount = (t: Transaction) =>
    t.counterpartyIban !== undefined &&
    [...ownNumbers].some((n) => t.counterpartyIban!.includes(n))
  const names = ownerNames.map(nameWords).filter((words) => words.length > 0)
  const isMine = (t: Transaction) => {
    const words = new Set(nameWords(`${t.label} ${t.counterpartyName ?? ''}`))
    return names.some((name) => name.every((w) => words.has(w)))
  }

  // Virements internes d'après la banque (IBAN chez TR, catégorie chez Bourso) ou d'après le
  // compte (un livret) : à moi, mais leur miroir sur un autre compte reste à trouver.
  const ownTransfer = new Set<string>()
  const result = transactions.map((t): Transaction => {
    const { pairedWith: _, ...rest } = t
    const flow = baseFlow(t, account(t).bank, fromOwnAccount(t), isMine(t))
    if (flow === 'internal' && t.kind === 'transfer' && !TR_INTERNAL_TYPES.includes(t.bankType ?? '')) {
      ownTransfer.add(t.id)
    }
    return { ...rest, flow }
  })

  const used = new Set<string>()
  const isSavings = (t: Transaction) => account(t).type === 'savings'
  for (const t of result) {
    if (!isSavings(t)) continue
    const mirror = result.find(
      (m) =>
        account(m).bank === account(t).bank &&
        account(m).type === 'current' &&
        !used.has(m.id) &&
        m.amount === -t.amount &&
        m.bookedOn === t.bookedOn &&
        m.kind === 'transfer',
    )
    if (!mirror) continue
    used.add(mirror.id)
    used.add(t.id)
    mirror.flow = 'internal'
    mirror.pairedWith = t.id
    t.pairedWith = mirror.id
  }

  for (const t of result) if (isSavings(t) && t.kind === 'transfer' && !used.has(t.id)) ownTransfer.add(t.id)

  const proven = (t: Transaction) => t.flow === 'self' || ownTransfer.has(t.id)
  const candidate = (t: Transaction) =>
    t.kind === 'transfer' && !used.has(t.id) && (t.flow !== 'internal' || ownTransfer.has(t.id))
  // Les virements à mon nom d'abord : ils l'emportent sur un virement à un tiers du même montant.
  const outgoing = result
    .filter((t) => t.amount < 0 && candidate(t))
    .sort((a, b) => Number(proven(b)) - Number(proven(a)))
  const incoming = result
    .filter((t) => t.amount > 0 && candidate(t))
    .sort((a, b) => Number(proven(b)) - Number(proven(a)))
  for (const t of outgoing) {
    if (used.has(t.id)) continue
    const mirror = incoming.find(
      (m) =>
        !used.has(m.id) &&
        m.account !== t.account &&
        m.amount === -t.amount &&
        (proven(t) || proven(m)) &&
        Math.abs(daysBetween(m.date, t.date)) <= PAIRING_WINDOW_DAYS,
    )
    if (!mirror) continue
    used.add(t.id)
    used.add(mirror.id)
    if (!isSavings(t)) t.flow = 'internal'
    t.pairedWith = mirror.id
    if (!isSavings(mirror)) mirror.flow = 'internal'
    mirror.pairedWith = t.id
  }
  for (const t of result) if (t.flow === 'self') t.flow = 'internal'
  return result
}

function baseFlow(t: Transaction, bank: Bank, fromOwnAccount: boolean, mine: boolean): Flow {
  if (bank === 'traderepublic' && TR_INTERNAL_TYPES.includes(t.bankType ?? '')) return 'internal'
  if (bank === 'boursobank' && BOURSO_INTERNAL_PARENTS.includes(t.bankParentCategory ?? '')) return 'internal'
  if (t.kind === 'transfer' && fromOwnAccount) return 'internal'
  if (t.kind === 'transfer' && mine) return 'self'
  return 'external'
}

/** Civilités ignorées dans un nom. */
const TITLES = new Set(['m', 'mr', 'mme', 'mlle', 'monsieur', 'madame', 'mademoiselle'])

/**
 * Mots d'un nom, sans casse, accents, ponctuation ni civilité : « M. Camille DUPONT » →
 * camille, dupont. Un nom correspond quand tous ses mots figurent dans le libellé, dans
 * n'importe quel ordre.
 */
export function nameWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !TITLES.has(w))
}

function daysBetween(a: string, b: string): number {
  return (Date.parse(a) - Date.parse(b)) / 86_400_000
}
