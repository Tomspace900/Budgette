import { authTables } from '@convex-dev/auth/server'
import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

/**
 * Identifiant de compte. Les premiers imports n'en connaissaient que cinq (`bourso`, `livretA`,
 * `tr`, `pea`, `ce`), toujours valides ; les comptes découverts depuis sont décrits dans les réglages.
 */
const account = v.string()
export const bank = v.union(v.literal('boursobank'), v.literal('traderepublic'), v.literal('caisseepargne'))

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
  flow: v.union(v.literal('internal'), v.literal('self'), v.literal('external')),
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

const targetFields = {
  salary: v.number(),
  envelope: v.number(),
  envelopeGroceries: v.number(),
  dca: v.number(),
  livretProvision: v.number(),
  goals: v.optional(v.record(v.string(), v.number())),
  incomes: v.optional(v.record(v.string(), v.number())),
  envelopes: v.optional(v.record(v.string(), v.number())),
}
const ruleFields = {
  id: v.string(),
  plannedId: v.optional(v.string()),
  contains: v.optional(v.string()),
  amount: v.optional(v.number()),
  mcc: v.optional(v.array(v.string())),
  merchant: v.optional(v.string()),
  account: v.optional(v.string()),
}

/** Réglages du budget, au même format que `StoredSettings` dans `src/domain/settings.ts`. */
export const settingsFields = {
  startMonth: v.string(),
  livretFloor: v.number(),
  tranches: v.object({ amount: v.number(), months: v.array(v.string()) }),
  categories: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      builtin: v.optional(v.boolean()),
      icon: v.optional(v.string()),
      color: v.optional(v.string()),
      nature: v.optional(
        // « salary » : ancienne nature du salaire, lue comme un revenu (`normalizeSettings`).
        v.union(v.literal('expense'), v.literal('income'), v.literal('salary'), v.literal('savings'), v.literal('internal')),
      ),
      // Identifiant de l'enveloppe (autrefois « essential » ou « pleasure », devenues des enveloppes).
      part: v.optional(v.string()),
      plannedId: v.optional(v.string()),
    }),
  ),
  planned: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      period: v.optional(v.union(v.literal('monthly'), v.literal('yearly'))),
      // Paiements par an d'une annuelle : plus utilisé, gardé pour les réglages déjà enregistrés.
      payments: v.optional(v.number()),
    }),
  ),
  rules: v.array(v.object({ ...ruleFields, categoryId: v.string() })),
  targetHistory: v.array(
    v.object({ from: v.string(), targets: v.object({ ...targetFields, planned: v.record(v.string(), v.number()) }) }),
  ),
  /** Mes noms, tels que les banques les écrivent : un virement qui en porte un est à moi. */
  ownerNames: v.optional(v.array(v.string())),
  /** Étape du démarrage en cours ; absente, le démarrage est fait. */
  onboardingStep: v.optional(v.string()),
  /** Objectifs d'épargne, au même format que `SavingsGoal` dans `src/domain/settings.ts`. */
  savingsGoals: v.optional(
    v.array(v.object({ id: v.string(), name: v.string(), type: v.union(v.literal('savings'), v.literal('investment')) })),
  ),
  /** Comptes suivis, au même format que `Account` dans `src/domain/accounts.ts`. */
  accounts: v.optional(
    v.array(
      v.object({
        id: v.string(),
        bank,
        type: v.union(v.literal('current'), v.literal('savings'), v.literal('investment')),
        name: v.string(),
        number: v.optional(v.string()),
        goal: v.optional(v.string()),
      }),
    ),
  ),
  /** Comptes d'épargne et de placement qui ont déjà reçu leur règle « compte → catégorie ». */
  accountRules: v.optional(v.array(v.string())),
  /** Enveloppes, au même format que `Envelope` dans `src/domain/settings.ts`. */
  envelopes: v.optional(v.array(v.object({ id: v.string(), name: v.string() }))),
  /** Revenus prévus, au même format que `ExpectedIncome` dans `src/domain/settings.ts`. */
  incomes: v.optional(v.array(v.object({ id: v.string(), name: v.string() }))),
  referenceIncome: v.optional(v.string()),
  /** Plus utilisé (revue du mois retirée), gardé pour le format enregistré. */
  reviewDismissed: v.optional(v.array(v.string())),
  projection: v.object({
    annualRate: v.number(),
    years: v.number(),
    peaValue: v.union(v.number(), v.null()),
    peaOpening: v.optional(v.number()),
  }),
}

export default defineSchema({
  ...authTables,

  transactions: defineTable({ userId: v.id('users'), ...transactionFields })
    .index('by_user_txId', ['userId', 'txId'])
    .index('by_user_month', ['userId', 'budgetMonth']),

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
  }).index('by_user_txId', ['userId', 'txId']),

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

  settings: defineTable({ userId: v.id('users'), ...settingsFields }).index('by_user', ['userId']),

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

  // Accès à une banque par Enable Banking (DSP2, lecture seule) : une session par banque reliée,
  // valable quelques mois. Ses comptes sont rattachés aux comptes Budgette.
  bankLinks: defineTable({
    userId: v.id('users'),
    sessionId: v.string(),
    aspsp: v.object({ name: v.string(), country: v.string() }),
    bank,
    validUntil: v.string(),
    accounts: v.array(
      v.object({
        uid: v.string(),
        /** Compte tel que la banque le décrit, proposé comme un compte lu dans un relevé. */
        proposal: v.object({
          id: v.string(),
          type: v.union(v.literal('current'), v.literal('savings'), v.literal('investment')),
          name: v.string(),
          number: v.optional(v.string()),
        }),
        /** Compte Budgette rattaché ; absent, pas encore choisi. */
        account: v.optional(account),
        /** Premier jour comptable demandé à la banque : avant, les opérations viennent des relevés. */
        from: v.optional(v.string()),
        /** Identifiants qu'ont portés ses opérations avant (accès précédent, ancien format). */
        previousKeys: v.optional(v.array(v.string())),
        /** Carte à débit immédiat : ses paiements sont déjà dans le compte courant, elle n'est pas lue. */
        ignored: v.optional(v.boolean()),
      }),
    ),
    lastSyncAt: v.optional(v.string()),
    lastAdded: v.optional(v.number()),
    lastError: v.optional(v.string()),
    /** La banque a refusé l'accès comme fini, avant même `validUntil`. */
    expired: v.optional(v.boolean()),
  }).index('by_user', ['userId']),

  // Autorisations bancaires en cours : à usage unique, valables le temps de passer par la banque.
  bankAuths: defineTable({
    userId: v.id('users'),
    state: v.string(),
    aspsp: v.object({ name: v.string(), country: v.string() }),
    bank,
    expiresAt: v.number(),
  }).index('by_state', ['state']),

  messages: defineTable({
    userId: v.id('users'),
    role: v.union(v.literal('user'), v.literal('model')),
    text: v.string(),
    /** Conversation terminée par « Nouvelle conversation » : gardée, mais plus affichée ni envoyée. */
    archived: v.optional(v.boolean()),
  }).index('by_user', ['userId']),
})
