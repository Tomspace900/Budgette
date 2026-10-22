import { DESCRIPTION_MAX, LABEL_MAX } from '../labels'
import { type CategoryNature, goalsIn, incomesIn, natureOf, NOT_PLANNED, plannedIn, type Settings, targetsFor } from '../settings'
import { txRef } from './refs'
import type { SelectionRow } from './selection'

/** Catégories et lignes du budget, avec leur nature : ce que le chat peut viser. */
export interface Catalog {
  categories: { id: string; name: string; nature: CategoryNature }[]
  lines: { id: string; name: string; nature: CategoryNature }[]
}

/** Les catégories, et les lignes du budget du mois affiché. */
export function catalogOf(settings: Settings, month: string): Catalog {
  const targets = targetsFor(settings, month)
  return {
    categories: settings.categories.map((c) => ({ id: c.id, name: c.name, nature: natureOf(c.id, settings) })),
    lines: [
      ...plannedIn(settings, targets).map((p) => ({ id: p.id, name: p.name, nature: 'expense' as const })),
      ...incomesIn(settings, targets).map((i) => ({ id: i.id, name: i.name, nature: 'income' as const })),
      ...goalsIn(settings, targets).map((g) => ({ id: g.id, name: g.name, nature: 'savings' as const })),
    ],
  }
}

/** Ligne du budget créée par une proposition, désignée par son nom tant qu'elle n'existe pas. */
export const NEW_LINE = 'new:'

/** Changement proposé sur une opération ; un champ absent ne change rien. */
export interface OperationChange {
  /** Référence courte de l'opération (`txRef`). */
  ref: string
  categoryId?: string
  /** Ligne du budget : un identifiant, `NOT_PLANNED` pour aucune, ou `NEW_LINE` + nom. */
  plannedId?: string
  /** Lissage en mois ; `null` le retire. */
  smoothing?: number | null
  exceptional?: boolean
  /** Libellé choisi ; `null` rend celui du relevé. */
  label?: string | null
  description?: string | null
}

export interface RuleChange {
  contains?: string
  merchant?: string
  amount?: number
  categoryId: string
  /** Un identifiant, ou `NEW_LINE` + nom. */
  plannedId?: string
}

export interface NewLine {
  name: string
  /** Cible en centimes : par mois, ou par an pour une annuelle. */
  amount: number
  yearly: boolean
}

/** Modifications vérifiées, prêtes à appliquer depuis la carte du chat. */
export interface ChangeSet {
  title: string
  /** Mois affiché pendant la demande : une ligne créée prend sa cible à partir de lui. */
  month: string
  operations: OperationChange[]
  rules: RuleChange[]
  lines: NewLine[]
}

/** Opération telle que le chat la désigne : son numéro dans le contexte, et sa catégorie actuelle. */
export type ChangeRow = SelectionRow & { categoryId: string }

const CONDITION = { type: 'STRING', description: 'Identifiant exact, tel que listé dans les données.' }

/** Déclaration de l'outil donné à Gemini : le modèle propose, l'utilisateur applique. */
export const CHANGES_TOOL = {
  name: 'proposer_modifications',
  description:
    "Prépare des modifications que l'utilisateur a demandées : sur des opérations (catégorie, ligne du budget, lissage, exceptionnelle, libellé, description), des règles de classement et de nouvelles lignes prévues. L'application les vérifie, renvoie les erreurs, puis les affiche sous ta réponse dans une carte que l'utilisateur applique lui-même. Rien n'est appliqué avant.",
  parameters: {
    type: 'OBJECT',
    properties: {
      titre: { type: 'STRING', description: 'Nom court de la proposition, ex. « Ordinateur lissé sur 3 ans ».' },
      operations: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            numero: { type: 'INTEGER', description: 'Numéro # de l’opération, tel qu’écrit dans la première colonne.' },
            categorie: CONDITION,
            ligne: { type: 'STRING', description: 'Identifiant d’une ligne du budget, nom d’une ligne de nouvelles_lignes, ou « aucune ».' },
            lissage: { type: 'INTEGER', description: 'Dépense lissée sur ce nombre de mois (2 à 60) ; 0 retire le lissage.' },
            exceptionnelle: { type: 'BOOLEAN', description: 'true : hors budget et hors marge ; false : de retour dans le budget.' },
            libelle: { type: 'STRING', description: 'Libellé affiché ; chaîne vide pour revenir à celui du relevé.' },
            description: { type: 'STRING', description: 'Ce qu’est l’opération ; chaîne vide pour l’effacer.' },
          },
          required: ['numero'],
        },
      },
      regles: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            libelle: { type: 'STRING', description: 'Texte cherché dans le libellé du relevé.' },
            mode: { type: 'STRING', enum: ['contient', 'exact'] },
            montant: { type: 'NUMBER', description: 'Montant exact en euros, négatif pour un débit ; seulement pour distinguer deux virements au même libellé.' },
            categorie: CONDITION,
            ligne: { type: 'STRING', description: 'Identifiant d’une ligne du budget ou nom d’une ligne de nouvelles_lignes.' },
          },
          required: ['libelle', 'mode', 'categorie'],
        },
      },
      nouvelles_lignes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            nom: { type: 'STRING' },
            montant: { type: 'NUMBER', description: 'Cible en euros, par mois (par an si annuelle).' },
            annuelle: { type: 'BOOLEAN' },
          },
          required: ['nom', 'montant'],
        },
      },
    },
    required: ['titre'],
  },
} as const

const text = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : undefined)
const list = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : [])

/**
 * Vérifie les arguments de l'outil : chaque modification invalide est écartée avec son erreur,
 * que le modèle reçoit pour se corriger. Ne garde que ce qui change quelque chose de possible.
 */
export function validateChanges(
  args: Record<string, unknown>,
  rows: ChangeRow[],
  catalog: Catalog,
  month: string,
): { changes: ChangeSet; errors: string[] } {
  const errors: string[] = []
  const fail = (message: string) => {
    errors.push(message)
    return false as const
  }
  const category = (id: unknown) => catalog.categories.find((c) => c.id === id)

  const lines: NewLine[] = []
  for (const item of list(args.nouvelles_lignes)) {
    const name = text(item.nom)?.slice(0, 40)
    const amount = Math.round(Number(item.montant) * 100)
    if (!name) errors.push('Nouvelle ligne sans nom.')
    else if (catalog.lines.some((l) => l.name.toLowerCase() === name.toLowerCase()) || lines.some((l) => l.name === name))
      errors.push(`La ligne « ${name} » existe déjà : utilise son identifiant.`)
    else if (!(amount > 0)) errors.push(`Ligne « ${name} » : montant manquant ou nul.`)
    else lines.push({ name, amount, yearly: item.annuelle === true })
  }

  /** Ligne visée, vérifiée contre la nature de la catégorie ; une ligne créée est une dépense prévue. */
  const line = (value: unknown, nature: CategoryNature, where: string): string | undefined | false => {
    const wanted = text(value)
    if (wanted === undefined || wanted === '') return undefined
    if (wanted.toLowerCase() === 'aucune') return NOT_PLANNED
    const created = lines.find((l) => l.name.toLowerCase() === wanted.toLowerCase())
    const existing = catalog.lines.find((l) => l.id === wanted)
    const target = created ? { nature: 'expense' as const, id: `${NEW_LINE}${created.name}` } : existing
    if (!target) return fail(`${where} : ligne « ${wanted} » inconnue.`)
    if (target.nature !== nature) return fail(`${where} : la ligne « ${wanted} » n'est pas de la nature de sa catégorie.`)
    return target.id
  }

  const operations: OperationChange[] = []
  const seen = new Set<number>()
  for (const item of list(args.operations)) {
    const number = Number(item.numero)
    const row = rows[number - 1]
    const where = `Opération #${number}`
    if (!row) {
      errors.push(`${where} inconnue.`)
      continue
    }
    if (seen.has(number)) {
      errors.push(`${where} proposée deux fois : une seule fois avec tous ses changements.`)
      continue
    }
    seen.add(number)
    const change: OperationChange = { ref: txRef(row.id) }
    let nature = category(row.categoryId)?.nature ?? 'expense'
    if (item.categorie !== undefined) {
      const target = category(item.categorie)
      if (!target) errors.push(`${where} : catégorie « ${String(item.categorie)} » inconnue.`)
      else {
        change.categoryId = target.id
        nature = target.nature
      }
    }
    const planned = line(item.ligne, nature, where)
    if (planned !== undefined && planned !== false) change.plannedId = planned
    if (item.lissage !== undefined) {
      const months = Number(item.lissage)
      if (nature !== 'expense') errors.push(`${where} : seule une dépense se lisse.`)
      else if (months === 0) change.smoothing = null
      else if (Number.isInteger(months) && months >= 2 && months <= 60) change.smoothing = months
      else errors.push(`${where} : lissage de 2 à 60 mois.`)
    }
    if (typeof item.exceptionnelle === 'boolean') {
      if (nature !== 'expense') errors.push(`${where} : seule une dépense est exceptionnelle.`)
      else if (item.exceptionnelle && change.smoothing) errors.push(`${where} : lissée ou exceptionnelle, pas les deux.`)
      else change.exceptional = item.exceptionnelle
    }
    if (item.libelle !== undefined) change.label = text(item.libelle)?.slice(0, LABEL_MAX) || null
    if (item.description !== undefined) change.description = text(item.description)?.slice(0, DESCRIPTION_MAX) || null
    if (Object.keys(change).length > 1) operations.push(change)
  }

  const rules: RuleChange[] = []
  for (const item of list(args.regles)) {
    const condition = text(item.libelle)
    const target = category(item.categorie)
    const where = `Règle « ${condition ?? ''} »`
    if (!condition || (item.mode === 'contient' && condition.length < 3)) {
      errors.push(`${where} : texte trop court pour désigner des opérations.`)
      continue
    }
    if (!target) {
      errors.push(`${where} : catégorie « ${String(item.categorie)} » inconnue.`)
      continue
    }
    const planned = line(item.ligne, target.nature, where)
    if (planned === false) continue
    const montant = Number(item.montant)
    rules.push({
      ...(item.mode === 'exact' ? { merchant: condition } : { contains: condition }),
      ...(Number.isFinite(montant) && montant !== 0 ? { amount: Math.round(montant * 100) } : {}),
      categoryId: target.id,
      ...(planned && planned !== NOT_PLANNED ? { plannedId: planned } : {}),
    })
  }

  const title = text(args.titre)?.slice(0, 80) || 'Modifications'
  return { changes: { title, month, operations, rules, lines }, errors }
}

/** Ce que le modèle reçoit en retour de l'outil. */
export function summarizeChanges(changes: ChangeSet, errors: string[]) {
  const count = changes.operations.length + changes.rules.length + changes.lines.length
  return {
    pret: count,
    ...(errors.length ? { erreurs: errors } : {}),
    consigne:
      count === 0
        ? 'Rien à proposer en l’état : corrige les erreurs et rappelle l’outil, ou explique pourquoi.'
        : "La carte s'affichera sous ta réponse ; l'utilisateur l'appliquera lui-même. Corrige les erreurs en rappelant l'outil avec la proposition complète (elle remplace celle-ci), puis résume en une phrase ce qui est prêt, sans dire que c'est fait.",
  }
}

/** Bloc affiché par l'application sous la réponse. */
export function changesBlock(changes: ChangeSet): string {
  const { title, ...body } = changes
  return `\n\n\`\`\`modifications ${title.replace(/\s+/g, ' ').trim()}\n${JSON.stringify(body)}\n\`\`\`\n\n`
}

/** Lit un bloc ```modifications ; `null` s'il est mal formé. */
export function parseChanges(source: string, title: string): ChangeSet | null {
  try {
    const raw = JSON.parse(source) as Partial<ChangeSet>
    if (typeof raw.month !== 'string') return null
    return {
      title: title || 'Modifications',
      month: raw.month,
      operations: Array.isArray(raw.operations) ? raw.operations.filter((o) => typeof o?.ref === 'string') : [],
      rules: Array.isArray(raw.rules) ? raw.rules.filter((r) => typeof r?.categoryId === 'string') : [],
      lines: Array.isArray(raw.lines) ? raw.lines.filter((l) => typeof l?.name === 'string' && l.amount > 0) : [],
    }
  } catch {
    return null
  }
}
