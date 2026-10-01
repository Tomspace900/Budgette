import { txRef } from './refs'

/** Opération telle que l'outil de sélection la voit : de quoi calculer et citer, rien de plus. */
export interface SelectionRow {
  id: string
  date: string
  label: string
  /** Montant signé en centimes. */
  amount: number
}

const WEEKDAYS = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam']
const euros = (cents: number) => Math.round(cents) / 100

/** Déclaration de l'outil donné à Gemini : le modèle choisit, l'application compte. */
export const SELECTION_TOOL = {
  name: 'selectionner_operations',
  description:
    "Retient un ensemble d'opérations (par leur numéro #) et renvoie les chiffres exacts calculés par l'application : nombre, total, moyenne, répartition par jour de la semaine, par mois et par libellé, et le libellé de chaque opération retenue pour vérification. Si afficher vaut true, l'application montre ces opérations sous la réponse. À appeler avant de citer un chiffre sur des opérations que tu as choisies toi-même.",
  parameters: {
    type: 'OBJECT',
    properties: {
      titre: { type: 'STRING', description: 'Nom court de la sélection, ex. « Bars de septembre ».' },
      numeros: {
        type: 'ARRAY',
        items: { type: 'INTEGER' },
        description: 'Numéros # des opérations retenues, tels qu’écrits dans la première colonne.',
      },
      afficher: {
        type: 'BOOLEAN',
        description: "true pour montrer la liste de ces opérations sous la réponse, false pour un calcul intermédiaire.",
      },
    },
    required: ['titre', 'numeros', 'afficher'],
  },
} as const

export interface Selection {
  title: string
  rows: SelectionRow[]
  /** Liste montrée sous la réponse. */
  shown?: boolean
}

/** Chiffres exacts d'une sélection, renvoyés au modèle. */
export function summarizeSelection(selection: Selection, unknown: number[]) {
  const { rows } = selection
  const total = rows.reduce((s, r) => s + r.amount, 0)
  const group = (key: (r: SelectionRow) => string) => {
    const map = new Map<string, { nombre: number; total: number }>()
    for (const r of rows) {
      const entry = map.get(key(r)) ?? { nombre: 0, total: 0 }
      entry.nombre += 1
      entry.total += r.amount
      map.set(key(r), entry)
    }
    return Object.fromEntries([...map].map(([k, v]) => [k, { nombre: v.nombre, total: euros(v.total) }]))
  }
  return {
    titre: selection.title,
    nombre: rows.length,
    total: euros(total),
    moyenne: rows.length ? euros(total / rows.length) : 0,
    parJour: group((r) => WEEKDAYS[new Date(`${r.date}T00:00:00Z`).getUTCDay()]),
    parMois: group((r) => r.date.slice(0, 7)),
    parLibelle: group((r) => r.label),
    operations: rows.map((r) => `${r.date} ${r.label} ${euros(r.amount)}`),
    ...(unknown.length ? { numerosInconnus: unknown } : {}),
    consigne:
      "Vérifie la liste : si une opération n'a rien à faire là ou s'il en manque, rappelle l'outil avec la sélection corrigée, qui remplacera celle-ci. Puis réponds avec ces chiffres, sans les recalculer.",
  }
}

/** Bloc affiché par l'application : références stables, titre et ordre chronologique. */
export function selectionBlock(selection: Selection): string {
  const rows = [...selection.rows].sort((a, b) => a.date.localeCompare(b.date))
  return `\n\n\`\`\`operations ${selection.title.replace(/\s+/g, ' ').trim()}\n${rows.map((r) => txRef(r.id)).join('\n')}\n\`\`\`\n\n`
}
