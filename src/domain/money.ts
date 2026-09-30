/** Tous les montants sont manipulés en centimes entiers. */

/** « -1 500,00 » (format français, espaces insécables compris) → -150000 */
export function parseFrenchAmount(raw: string): number {
  return toCents(raw.replace(/[\s  ]/g, '').replace(',', '.'))
}

/** « 35.600000 » ou « -17.79 » → centimes */
export function parseDecimalAmount(raw: string): number {
  return toCents(raw.trim())
}

function toCents(normalized: string): number {
  const value = Number(normalized)
  if (normalized === '' || !Number.isFinite(value)) {
    throw new Error(`Montant illisible : « ${normalized} »`)
  }
  return Math.round(value * 100)
}

const eur = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
})

export function formatEur(cents: number, opts?: { sign?: boolean }): string {
  const text = eur.format(cents / 100)
  return opts?.sign && cents > 0 ? `+${text}` : text
}
