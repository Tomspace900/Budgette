import { accountOf } from './accounts'
import { shownLabel } from './labels'
import { goalsOf, incomesOf, resolveCategory, type Settings } from './settings'
import type { Transaction } from './types'

const HEADER = ['Date', 'Mois budgétaire', 'Compte', 'Libellé', 'Montant', 'Catégorie', 'Dépense prévue', 'Flux', 'Exceptionnelle', 'Libellé du relevé', 'Description']
const FLOW = { internal: 'Interne', self: 'À mon nom', external: 'Externe' }

/** CSV des opérations classées, lisible par un tableur français (séparateur « ; », virgule décimale). */
export function buildTransactionsCsv(
  transactions: Transaction[],
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): string {
  const categories = new Map(settings.categories.map((c) => [c.id, c.name]))
  // Toutes les lignes prévues : dépenses, revenus et objectifs d'épargne.
  const planned = new Map(
    [...settings.planned, ...incomesOf(settings), ...goalsOf(settings)].map((p) => [p.id, p.name] as const),
  )
  const rows = [...transactions]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((t) => {
      const resolution = resolveCategory(t, settings)
      return [
        t.date,
        t.budgetMonth,
        accountOf(t.account, settings.accounts).name,
        shownLabel(t),
        (t.amount / 100).toFixed(2).replace('.', ','),
        categories.get(resolution.categoryId) ?? '',
        resolution.plannedId ? (planned.get(resolution.plannedId) ?? '') : '',
        FLOW[t.flow],
        exceptionalIds.has(t.id) ? 'Oui' : '',
        t.customLabel ? t.label : '',
        t.description ?? '',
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
