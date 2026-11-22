import { matchMerchant } from './merchants'
import type { Transaction } from './types'

/** Libellé affiché d'une opération : celui choisi, sinon l'enseigne reconnue, sinon celui du relevé. */
export const shownLabel = (
  t: Pick<Transaction, 'label' | 'customLabel'> & Partial<Pick<Transaction, 'rawLabel' | 'kind'>>,
): string => t.customLabel || matchMerchant(t)?.name || t.label

/** Longueurs maximales d'un libellé choisi et d'une description. */
export const LABEL_MAX = 60
export const DESCRIPTION_MAX = 160

/** Libellé et description posés sur une opération (annotations). */
export interface Naming {
  label?: string
  description?: string
}

/**
 * Opérations avec leur libellé choisi et leur description. Une opération sans annotation est
 * rendue telle quelle ; les autres sont copiées, jamais modifiées.
 */
export function withNaming(transactions: Transaction[], naming: ReadonlyMap<string, Naming>): Transaction[] {
  if (naming.size === 0) return transactions
  return transactions.map((t) => {
    const n = naming.get(t.id)
    if (!n?.label && !n?.description) return t
    return { ...t, ...(n.label ? { customLabel: n.label } : {}), ...(n.description ? { description: n.description } : {}) }
  })
}

/** Opération après un changement de libellé ou de description : absent, inchangé ; `null` ou vide, effacé. */
export function renamed(t: Transaction, change: { label?: string | null; description?: string | null }): Transaction {
  const clean = (text: string | null | undefined, max: number) => text?.replace(/\s+/g, ' ').trim().slice(0, max) || undefined
  const { customLabel, description, ...rest } = t
  const label = change.label === undefined ? customLabel : clean(change.label, LABEL_MAX)
  const about = change.description === undefined ? description : clean(change.description, DESCRIPTION_MAX)
  return { ...rest, ...(label ? { customLabel: label } : {}), ...(about ? { description: about } : {}) }
}
