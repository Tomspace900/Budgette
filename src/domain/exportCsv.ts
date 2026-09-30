import { ACCOUNTS } from './accounts'
import { resolveCategory, type Settings } from './settings'
import type { Transaction } from './types'

const HEADER = ['Date', 'Mois budgétaire', 'Compte', 'Libellé', 'Montant', 'Catégorie', 'Poste planifié', 'Flux', 'Exceptionnelle']
const FLOW = { internal: 'Interne', self: 'À mon nom', external: 'Externe' }

/** CSV des opérations classées, lisible par un tableur français (séparateur « ; », virgule décimale). */
export function buildTransactionsCsv(
  transactions: Transaction[],
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): string {
  const categories = new Map(settings.categories.map((c) => [c.id, c.name]))
  const lines = new Map(settings.lines.map((l) => [l.id, l.name]))
  const rows = [...transactions]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((t) => {
      const resolution = resolveCategory(t, settings)
      return [
        t.date,
        t.budgetMonth,
        ACCOUNTS[t.account].name,
        t.label,
        (t.amount / 100).toFixed(2).replace('.', ','),
        t.isSalary ? 'Salaire' : resolution ? (categories.get(resolution.categoryId) ?? '') : '',
        resolution?.lineId ? (lines.get(resolution.lineId) ?? '') : '',
        FLOW[t.flow],
        exceptionalIds.has(t.id) ? 'Oui' : '',
      ]
    })
  // Le BOM fait reconnaître l'UTF-8 à Excel.
  return `﻿${[HEADER, ...rows].map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`
}

function cell(value: string): string {
  // Un libellé commençant par = + - @ serait interprété comme une formule par un tableur.
  const safe = /^[=+@]|^-(?!\d)/.test(value) ? `'${value}` : value
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}
