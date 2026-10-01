import type { Transaction } from './types'

/** Thème de dépense, commun à tous les comptes (Logement, Transports…). */
export interface Category {
  id: string
  name: string
  /** Catégorie dont l'application a besoin, non supprimable. */
  builtin?: boolean
  /** Icône et couleur choisies ; absentes, `categoryStyle` fournit celles par défaut. */
  icon?: string
  color?: string
}

/**
 * Poste planifié sur le compte courant (loyer, abonnements…) : une dépense attendue
 * avec une cible mensuelle, rangée dans une catégorie comme n'importe quelle autre.
 */
export interface Line {
  id: string
  name: string
  categoryId: string
}

/** Toutes les conditions renseignées doivent être vraies. Cible : un poste ou une catégorie. */
export interface Rule {
  id: string
  categoryId?: string
  lineId?: string
  /** Texte recherché dans le libellé, sans tenir compte de la casse. */
  contains?: string
  /** Montant exact en centimes, pour distinguer deux virements au même libellé. */
  amount?: number
  /** Codes marchands (Trade Republic). */
  mcc?: string[]
}

/** Cibles mensuelles en centimes. */
export interface Targets {
  salary: number
  /** Enveloppe carte Trade Republic. */
  envelope: number
  /** Part de l'enveloppe prévue pour les courses ; le reste va aux sorties et plaisirs. */
  envelopeGroceries: number
  dca: number
  livretProvision: number
  lines: Record<string, number>
}

export interface Settings {
  /** Premier mois où le fonctionnement à trois comptes s'applique ; avant, mois de rodage. */
  startMonth: string
  /** Matelas d'urgence sanctuarisé sur le Livret A. */
  livretFloor: number
  tranches: { amount: number; months: string[] }
  categories: Category[]
  lines: Line[]
  /** Évaluées dans l'ordre : la première qui correspond l'emporte. */
  rules: Rule[]
  /** Cibles datées : un changement ne réécrit pas les mois antérieurs. Trié par `from`. */
  targetHistory: { from: string; targets: Targets }[]
  /** Classement manuel d'une opération (poste ou catégorie), prioritaire sur les règles. */
  assignments: Record<string, string>
  /** Hypothèses de la projection du PEA. */
  projection: {
    /** Rendement annuel supposé (0.05 = 5 %). */
    annualRate: number
    years: number
    /** Valeur actuelle du PEA saisie à la main ; null = total investi connu des relevés. */
    peaValue: number | null
    /** Sommes versées sur le PEA avant le premier relevé importé ; absent = 0. */
    peaOpening?: number
  }
}

/** Catégorie des courses : sa part carte se mesure à la cible « courses » de l'enveloppe. */
export const GROCERIES = 'daily'
/** Catégorie de repli quand rien ne classe l'opération. */
export const FALLBACK = 'misc'

const toLine = (lineId: string, contains: string, amount?: number): Rule => ({
  id: `r-${lineId}-${slug(contains)}`,
  lineId,
  contains,
  ...(amount === undefined ? {} : { amount }),
})
const keywords = (categoryId: string, words: string[]): Rule[] =>
  words.map((contains) => ({ id: `r-${categoryId}-${slug(contains)}`, categoryId, contains }))
const merchants = (categoryId: string, mcc: string[]): Rule => ({
  id: `r-${categoryId}-mcc`,
  categoryId,
  mcc,
})
function slug(text: string): string {
  // Le point est conservé : « MAIF » et « M.A.I.F » doivent donner deux identifiants distincts.
  return text.toLowerCase().replace(/[^a-z0-9.]+/g, '')
}

/**
 * Réglages d'une base vierge : des catégories et des règles génériques, aucun montant.
 * Les cibles, le bailleur, le calendrier d'épargne… sont propres à chacun et se règlent
 * dans l'application ; ils sont enregistrés dans Convex, jamais dans le code.
 */
export const DEFAULT_SETTINGS: Settings = {
  startMonth: '2000-01',
  livretFloor: 0,
  tranches: { amount: 0, months: [] },
  categories: [
    { id: 'housing', name: 'Logement' },
    { id: GROCERIES, name: 'Courses et quotidien', builtin: true },
    { id: 'outings', name: 'Restos et sorties' },
    { id: 'leisure', name: 'Loisirs et culture' },
    { id: 'transport', name: 'Transports' },
    { id: 'shopping', name: 'Shopping' },
    { id: 'travel', name: 'Vacances et voyages' },
    { id: 'subscriptions', name: 'Abonnements et services' },
    { id: 'health', name: 'Santé' },
    { id: 'finance', name: 'Finances et épargne' },
    { id: 'work', name: 'Dépenses pro' },
    { id: FALLBACK, name: 'Divers', builtin: true },
  ],
  lines: [
    { id: 'rent', name: 'Loyer', categoryId: 'housing' },
    { id: 'loan', name: 'Crédit', categoryId: 'finance' },
    { id: 'commute', name: 'Abonnement transport', categoryId: 'transport' },
    { id: 'gas', name: 'Énergie', categoryId: 'housing' },
    { id: 'telecom', name: 'Box et mobile', categoryId: 'subscriptions' },
    { id: 'tech', name: 'Abonnements logiciels', categoryId: 'subscriptions' },
    { id: 'insurance', name: 'Assurance habitation', categoryId: 'housing' },
  ],
  rules: [
    // Postes planifiés. Le loyer et le crédit dépendent d'un bénéficiaire : à régler soi-même.
    ...['MAX JEUNE', 'NAVIGO'].map((word) => toLine('commute', word)),
    ...['EDF', 'ENGIE', 'TOTALENERGIES'].map((word) => toLine('gas', word)),
    ...['BOUYGUES', 'ORANGE', 'SFR', 'FREE MOBILE'].map((word) => toLine('telecom', word)),
    ...['ANTHROPIC', 'OPENAI', 'CURSOR', 'GITHUB', 'VERCEL', 'CONVEX'].map((word) => toLine('tech', word)),
    ...['MAIF', 'M.A.I.F', 'MACIF', 'MATMUT'].map((word) => toLine('insurance', word)),
    // Enseignes courantes. L'ordre compte : « Pluxee*MONOPRIX » est une course, pas un resto.
    ...keywords('subscriptions', ['AMAZON PRIME', 'NETFLIX', 'SPOTIFY', 'ICLOUD']),
    ...keywords(GROCERIES, ['MONOPRIX', 'U EXPRESS', 'CARREFOUR', 'LIDL', 'AUCHAN', 'LECLERC', 'FRANPRIX']),
    ...keywords('outings', ['UBER *EATS', 'DELIVEROO', 'PLUXEE', 'NEWREST', 'MCDONALD', 'BURGER KING']),
    ...keywords('housing', ['IKEA', 'MATHON', 'LEROY MERLIN', 'CASTORAMA']),
    ...keywords('shopping', ['AMAZON', 'PAYPAL', 'XIAOMI', 'FNAC', 'UNIQLO', 'RITUALS', 'ZARA', 'DECATHLON']),
    ...keywords('travel', ['SNCF', 'EASYJET', 'TRANSAVIA', 'AIRBNB', 'BOOKING']),
    ...keywords('transport', ['VELIB', 'YEGO', 'COOLTRA', 'BOLT', 'DOTT', 'LIME']),
    ...keywords('leisure', ['PISC ', 'ARKOSE', 'UGC']),
    ...keywords('health', ['PHARMACIE', 'DOCTOLIB']),
    ...keywords(FALLBACK, ['RETRAIT DAB', 'LYDIA']),
    // Codes marchands de la carte Trade Republic.
    merchants(GROCERIES, ['5411', '5422', '5451', '5462', '5499']),
    merchants('outings', ['5811', '5812', '5813', '5814']),
    merchants('transport', ['4111', '4121', '4131', '4789', '7512']),
    merchants('leisure', ['7832', '7922', '7941', '7991', '7997', '7999']),
    merchants('shopping', ['5311', '5651', '5691', '5732', '5942', '5945', '5999']),
    merchants('health', ['5912', '8011', '8021', '8062', '8099']),
  ],
  targetHistory: [
    {
      from: '2000-01',
      targets: {
        salary: 0,
        envelope: 0,
        envelopeGroceries: 0,
        dca: 0,
        livretProvision: 0,
        lines: {},
      },
    },
  ],
  assignments: {},
  projection: { annualRate: 0.05, years: 10, peaValue: null },
}

/** Cibles en vigueur pour un mois : la dernière version datée au plus tard de ce mois. */
export function targetsFor(settings: Settings, month: string): Targets {
  const history = settings.targetHistory
  return (history.findLast((h) => h.from <= month) ?? history[0]).targets
}

/** Marge cible : salaire moins tout ce qui est planifié sur le compte courant. */
export function cushionTarget(settings: Settings, targets: Targets): number {
  const planned = settings.lines.reduce((s, l) => s + (targets.lines[l.id] ?? 0), 0)
  return targets.salary - planned - targets.livretProvision - targets.envelope - targets.dca
}

/** Une opération se classe si c'est une dépense ou recette réelle : compte courant ou carte. */
export function isClassifiable(t: Transaction): boolean {
  if (t.account === 'bourso') return t.flow !== 'internal' && !t.isSalary
  return t.account === 'tr' && t.kind === 'card'
}

export function matchesRule(t: Transaction, r: Rule): boolean {
  if (r.amount !== undefined && r.amount !== t.amount) return false
  if (r.mcc && !r.mcc.includes(t.mcc ?? '')) return false
  if (r.contains) {
    const haystack = `${t.rawLabel} ${t.label} ${t.note ?? ''}`.toLowerCase()
    if (!haystack.includes(r.contains.toLowerCase())) return false
  }
  return r.contains !== undefined || r.mcc !== undefined
}

export interface Resolution {
  categoryId: string
  /** Poste planifié auquel l'opération est rattachée, le cas échéant. */
  lineId?: string
  source: 'manual' | 'rule' | 'default'
  ruleId?: string
}

/** Classement d'une opération : choix manuel, puis première règle, puis « Divers ». */
export function resolveCategory(t: Transaction, settings: Settings): Resolution | null {
  if (!isClassifiable(t)) return null
  // Les postes planifiés n'existent que sur le compte courant.
  const line = (id: string | undefined) =>
    t.account === 'bourso' ? settings.lines.find((l) => l.id === id) : undefined
  const category = (id: string | undefined) => settings.categories.find((c) => c.id === id)
  const target = (lineId: string | undefined, categoryId: string | undefined) => {
    const l = line(lineId)
    if (l) return { categoryId: category(l.categoryId)?.id ?? FALLBACK, lineId: l.id }
    const c = category(categoryId)
    return c ? { categoryId: c.id } : null
  }

  const manual = settings.assignments[t.id]
  const chosen = manual ? target(manual, manual) : null
  if (chosen) return { ...chosen, source: 'manual' }
  for (const r of settings.rules) {
    if (!matchesRule(t, r)) continue
    const hit = target(r.lineId, r.categoryId)
    if (hit) return { ...hit, source: 'rule', ruleId: r.id }
  }
  return { categoryId: FALLBACK, source: 'default' }
}

/** Version du format des réglages enregistrés. */
export const SETTINGS_VERSION = 3

/**
 * Reprend des réglages enregistrés dans un ancien format. La version 3 sépare catégories
 * (thèmes communs à tous les comptes) et postes planifiés : catégories, règles et classements
 * repartent des valeurs par défaut, les cibles chiffrées sont conservées.
 */
export function upgradeSettings(saved: unknown, fromVersion: number): Settings {
  if (fromVersion >= SETTINGS_VERSION) return saved as Settings
  const old = saved as {
    startMonth?: string
    targetHistory?: { from: string; targets: Partial<Targets> & { categories?: Record<string, number> } }[]
  }
  const defaults = DEFAULT_SETTINGS.targetHistory[0].targets
  const history = (old.targetHistory ?? []).map(({ from, targets }) => {
    const previous = targets.categories ?? {}
    // L'ancien poste « transport » s'appelle désormais « commute ».
    const amount = (id: string) => previous[id === 'commute' ? 'transport' : id] ?? defaults.lines[id] ?? 0
    return {
      from,
      targets: {
        salary: targets.salary ?? defaults.salary,
        envelope: targets.envelope ?? defaults.envelope,
        envelopeGroceries: previous.groceries ?? defaults.envelopeGroceries,
        dca: targets.dca ?? defaults.dca,
        livretProvision: targets.livretProvision ?? defaults.livretProvision,
        lines: Object.fromEntries(DEFAULT_SETTINGS.lines.map((l) => [l.id, amount(l.id)])),
      },
    }
  })
  return {
    ...DEFAULT_SETTINGS,
    startMonth: old.startMonth ?? DEFAULT_SETTINGS.startMonth,
    targetHistory: history.length > 0 ? history : DEFAULT_SETTINGS.targetHistory,
  }
}
