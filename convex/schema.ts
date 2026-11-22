import { authTables } from '@convex-dev/auth/server'
import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

/** Identifiant d'un compte déclaré dans les réglages (`accounts`). */
const account = v.string()
export const bank = v.string()
export const aspspValidator = v.object({ name: v.string(), country: v.string() })
export const accountType = v.union(v.literal('current'), v.literal('savings'), v.literal('investment'))
export const categoryNature = v.union(
  v.literal('expense'),
  v.literal('income'),
  v.literal('savings'),
  v.literal('internal'),
)
export const budgetLineKind = v.union(
  v.literal('planned'),
  v.literal('income'),
  v.literal('envelope'),
  v.literal('goal'),
)
export const plannedPeriod = v.union(v.literal('monthly'), v.literal('yearly'))
export const goalType = v.union(v.literal('savings'), v.literal('investment'))
export const aiProvider = v.union(v.literal('gemini'), v.literal('openai'))
export const aiCallKind = v.union(
  v.literal('chat'),
  v.literal('classify'),
  v.literal('naming'),
  v.literal('test'),
)
export const mcpScope = v.union(v.literal('read'), v.literal('write'))

export const projectionValidator = v.object({
  annualRate: v.number(),
  years: v.number(),
  peaValue: v.union(v.number(), v.null()),
  peaOpening: v.number(),
})

export const targetFields = {
  incomes: v.record(v.string(), v.number()),
  envelopes: v.record(v.string(), v.number()),
  goals: v.record(v.string(), v.number()),
  planned: v.record(v.string(), v.number()),
  parts: v.record(v.string(), v.string()),
  defaultEnvelope: v.string(),
}

export const ruleConditionFields = {
  categoryId: v.string(),
  plannedId: v.optional(v.string()),
  contains: v.optional(v.string()),
  amount: v.optional(v.number()),
  mcc: v.optional(v.array(v.string())),
  merchant: v.optional(v.string()),
  account: v.optional(v.string()),
}

/** Opération normalisée, telle que produite par les parsers de `src/domain`. */
export const transactionFields = {
  /** Identifiant stable issu du relevé : un réimport retrouve la même opération. */
  txId: v.string(),
  account,
  bookedOn: v.string(),
  date: v.string(),
  budgetMonth: v.string(),
  /** Montant signé en centimes. */
  amount: v.number(),
  kind: v.union(
    v.literal('card'),
    v.literal('directDebit'),
    v.literal('transfer'),
    v.literal('withdrawal'),
    v.literal('trade'),
    v.literal('interest'),
    v.literal('other'),
  ),
  flow: v.union(v.literal('internal'), v.literal('external')),
  label: v.string(),
  rawLabel: v.string(),
  note: v.optional(v.string()),
  isSalary: v.boolean(),
  bankCategory: v.optional(v.string()),
  bankParentCategory: v.optional(v.string()),
  bankType: v.optional(v.string()),
  mcc: v.optional(v.string()),
  fee: v.optional(v.number()),
  tax: v.optional(v.number()),
  counterpartyIban: v.optional(v.string()),
  counterpartyName: v.optional(v.string()),
  accountNumber: v.optional(v.string()),
  pairedWith: v.optional(v.string()),
}

export default defineSchema({
  ...authTables,

  transactions: defineTable({
    userId: v.id('users'),
    ...transactionFields,
    /** Écartée par `oneSourcePerAccount` (relevé après bascule ou banque avant bascule). */
    superseded: v.boolean(),
    /** Texte normalisé (sans accents ni casse) pour la recherche plein texte. */
    searchText: v.string(),
  })
    .index('by_user_txId', ['userId', 'txId'])
    .index('by_user_month', ['userId', 'superseded', 'budgetMonth'])
    .index('by_user_account', ['userId', 'account', 'bookedOn'])
    .index('by_user_date', ['userId', 'superseded', 'date'])
    .searchIndex('search_text', {
      searchField: 'searchText',
      filterFields: ['userId', 'superseded', 'account', 'budgetMonth'],
    }),

  // Résumés mensuels matérialisés (1 doc par mois ayant au moins une opération active).
  monthSummaries: defineTable({
    userId: v.id('users'),
    month: v.string(),
    txCount: v.number(),
    unclassifiedCount: v.number(),
    cushionLeft: v.number(),
    spent: v.number(),
    budget: v.number(),
    expectedIncome: v.number(),
    otherIncomeTotal: v.number(),
    realSavingsNet: v.number(),
    exceptionalTotal: v.number(),
    categorySpent: v.record(v.string(), v.number()),
    saveback: v.number(),
  }).index('by_user_month', ['userId', 'month']),

  // Ce que l'utilisateur ajoute à une opération. Séparé des relevés pour
  // qu'un réimport ou une suppression de relevé ne l'efface jamais.
  annotations: defineTable({
    userId: v.id('users'),
    txId: v.string(),
    /** Catégorie choisie à la main. */
    assignment: v.optional(v.string()),
    /** Dépense prévue choisie à la main ; chaîne vide : détachée de toute dépense prévue. */
    planned: v.optional(v.string()),
    /** Exceptionnelle : hors budget et hors marge, comptée dans l'épargne réelle. */
    exceptional: v.optional(v.boolean()),
    /** Lissée dans la marge sur ce nombre de mois, à partir du mois où elle passe. */
    smoothMonths: v.optional(v.number()),
    /** Classement issu d'une suggestion Gemini acceptée. */
    aiAccepted: v.optional(v.boolean()),
    /** Libellé choisi, affiché à la place de celui du relevé. */
    label: v.optional(v.string()),
    /** Ce qu'est l'opération, en quelques mots. */
    description: v.optional(v.string()),
    /** Gemini a déjà proposé un libellé pour l'opération, qu'il l'ait changé ou non. */
    named: v.optional(v.boolean()),
  })
    .index('by_user_txId', ['userId', 'txId'])
    .index('by_user_assignment', ['userId', 'assignment'])
    .index('by_user_planned', ['userId', 'planned'])
    .index('by_user_smoothed', ['userId', 'smoothMonths'])
    .index('by_user_exceptional', ['userId', 'exceptional']),

  imports: defineTable({
    userId: v.id('users'),
    fileName: v.string(),
    importedAt: v.string(),
    bank,
    accounts: v.array(account),
    from: v.string(),
    to: v.string(),
    added: v.number(),
    duplicates: v.number(),
    balanceCheck: v.optional(
      v.object({ checkedDays: v.number(), mismatches: v.array(v.string()) }),
    ),
  }).index('by_user', ['userId']),

  balances: defineTable({
    userId: v.id('users'),
    account,
    amount: v.number(),
    asOf: v.string(),
  }).index('by_user_account', ['userId', 'account']),

  balanceSnapshots: defineTable({
    userId: v.id('users'),
    account,
    asOf: v.string(),
    amount: v.number(),
    source: v.union(v.literal('csv'), v.literal('bank'), v.literal('manual')),
    balanceType: v.optional(v.string()),
  }).index('by_user_account_date', ['userId', 'account', 'asOf']),

  // Préférences du propriétaire : un document unique par utilisateur.
  userPrefs: defineTable({
    userId: v.id('users'),
    livretFloor: v.number(),
    ownerNames: v.array(v.string()),
    referenceIncome: v.optional(v.string()),
    projection: projectionValidator,
  }).index('by_user', ['userId']),

  // Comptes déclarés.
  accounts: defineTable({
    userId: v.id('users'),
    accountId: v.string(),
    bank,
    bankName: v.optional(v.string()),
    aspsp: v.optional(aspspValidator),
    type: accountType,
    name: v.string(),
    number: v.optional(v.string()),
    goal: v.optional(v.string()),
    syncFrom: v.optional(v.string()),
    autoRuleCreated: v.boolean(),
  })
    .index('by_user', ['userId'])
    .index('by_user_key', ['userId', 'accountId']),

  // Catégories de classement.
  categories: defineTable({
    userId: v.id('users'),
    categoryId: v.string(),
    name: v.string(),
    nature: categoryNature,
    order: v.number(),
    icon: v.optional(v.string()),
    color: v.optional(v.string()),
  })
    .index('by_user', ['userId'])
    .index('by_user_key', ['userId', 'categoryId']),

  // Lignes du budget : dépenses prévues, revenus prévus, enveloppes et objectifs d'épargne.
  budgetLines: defineTable({
    userId: v.id('users'),
    lineId: v.string(),
    kind: budgetLineKind,
    name: v.string(),
    order: v.number(),
    period: v.optional(plannedPeriod),
    goalType: v.optional(goalType),
  })
    .index('by_user', ['userId'])
    .index('by_user_kind', ['userId', 'kind'])
    .index('by_user_key', ['userId', 'lineId']),

  // Budgets datés (cibles mensuelles à partir de `from`).
  budgets: defineTable({
    userId: v.id('users'),
    from: v.string(),
    ...targetFields,
  }).index('by_user_from', ['userId', 'from']),

  // Règles de classement automatique.
  rules: defineTable({
    userId: v.id('users'),
    ruleId: v.string(),
    order: v.number(),
    ...ruleConditionFields,
  })
    .index('by_user', ['userId'])
    .index('by_user_key', ['userId', 'ruleId'])
    .index('by_user_account', ['userId', 'account']),

  // Clés d'accès (passkeys) du propriétaire : une par appareil ou par trousseau synchronisé.
  passkeys: defineTable({
    userId: v.id('users'),
    /** Identifiant WebAuthn de la clé, en base64url. */
    credentialId: v.string(),
    publicKey: v.bytes(),
    counter: v.number(),
    transports: v.optional(v.array(v.string())),
    name: v.string(),
    lastUsedAt: v.optional(v.number()),
  })
    .index('by_credentialId', ['credentialId'])
    .index('by_user', ['userId']),

  // Défis WebAuthn en attente de réponse : à usage unique, valables quelques minutes.
  passkeyChallenges: defineTable({
    challenge: v.string(),
    kind: v.union(v.literal('registration'), v.literal('authentication')),
    userId: v.optional(v.id('users')),
    expiresAt: v.number(),
  }),

  // Accès à une banque par Enable Banking (DSP2, lecture seule) : une session par banque reliée.
  // Ses comptes se rattachent aux comptes déclarés par leur numéro, tiré de l'IBAN.
  bankLinks: defineTable({
    userId: v.id('users'),
    sessionId: v.string(),
    aspsp: v.object({ name: v.string(), country: v.string() }),
    bank,
    validUntil: v.string(),
    accounts: v.array(
      v.object({
        uid: v.string(),
        /** Numéro tiré de l'IBAN ; absent pour une carte. */
        number: v.optional(v.string()),
        /** Carte à débit immédiat : ses paiements sont déjà dans le compte courant, elle n'est pas lue. */
        card: v.boolean(),
        /** Dernière synchronisation réussie. */
        syncedAt: v.optional(v.string()),
        /** Erreur de la dernière synchronisation, effacée par la suivante qui réussit. */
        error: v.optional(v.string()),
        /** Lectures des dernières 24 heures (`readLimit`) ; absent, aucune. */
        reads: v.optional(v.array(v.string())),
      }),
    ),
  }).index('by_user', ['userId']),

  // Autorisations bancaires en cours : à usage unique, valables le temps de passer par la banque.
  bankAuths: defineTable({
    userId: v.id('users'),
    state: v.string(),
    aspsp: v.object({ name: v.string(), country: v.string() }),
    bank,
    /** Compte à connecter au retour ; absent pour un renouvellement. */
    account: v.optional(v.string()),
    expiresAt: v.number(),
  }).index('by_state', ['state']),

  messages: defineTable({
    userId: v.id('users'),
    role: v.union(v.literal('user'), v.literal('model')),
    text: v.string(),
    /** Conversation terminée par « Nouvelle conversation » : gardée, mais plus affichée ni envoyée. */
    archived: v.optional(v.boolean()),
  }).index('by_user', ['userId']),

  // Journal des appels LLM : modèle, durée, jetons et statut (borné à 500 entrées par utilisateur).
  aiCallLogs: defineTable({
    userId: v.id('users'),
    kind: aiCallKind,
    provider: aiProvider,
    model: v.string(),
    status: v.union(v.literal('ok'), v.literal('error')),
    durationMs: v.number(),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    error: v.optional(v.string()),
    createdAt: v.number(),
  }).index('by_user_time', ['userId', 'createdAt']),

  // Jetons d'accès MCP : secret jamais stocké en clair (SHA-256 hex uniquement).
  mcpTokens: defineTable({
    userId: v.id('users'),
    name: v.string(),
    prefix: v.string(),
    tokenHash: v.string(),
    scope: mcpScope,
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index('by_hash', ['tokenHash'])
    .index('by_user', ['userId']),
})
