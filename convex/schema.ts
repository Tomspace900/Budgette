import { authTables } from '@convex-dev/auth/server'
import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

const account = v.union(v.literal('bourso'), v.literal('livretA'), v.literal('tr'), v.literal('pea'))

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
}
const ruleFields = {
  id: v.string(),
  plannedId: v.optional(v.string()),
  contains: v.optional(v.string()),
  amount: v.optional(v.number()),
  mcc: v.optional(v.array(v.string())),
  merchant: v.optional(v.string()),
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
    }),
  ),
  planned: v.array(v.object({ id: v.string(), name: v.string() })),
  rules: v.array(v.object({ ...ruleFields, categoryId: v.string() })),
  targetHistory: v.array(
    v.object({ from: v.string(), targets: v.object({ ...targetFields, planned: v.record(v.string(), v.number()) }) }),
  ),
  projection: v.object({
    annualRate: v.number(),
    years: v.number(),
    peaValue: v.union(v.number(), v.null()),
    peaOpening: v.optional(v.number()),
  }),
}

/**
 * Réglages tels qu'ils peuvent être enregistrés : le format courant, ou le précédent où les
 * dépenses prévues étaient des « postes » rangés dans une catégorie (`lines`, `lineId`).
 * `convex/legacy.ts` convertit ce dernier ; ces champs disparaîtront une fois la base convertie.
 */
export const storedSettingsFields = {
  ...settingsFields,
  planned: v.optional(settingsFields.planned),
  lines: v.optional(v.array(v.object({ id: v.string(), name: v.string(), categoryId: v.optional(v.string()) }))),
  rules: v.array(v.object({ ...ruleFields, categoryId: v.optional(v.string()), lineId: v.optional(v.string()) })),
  targetHistory: v.array(
    v.object({
      from: v.string(),
      targets: v.object({
        ...targetFields,
        planned: v.optional(v.record(v.string(), v.number())),
        lines: v.optional(v.record(v.string(), v.number())),
      }),
    }),
  ),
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
    /** Catégorie choisie à la main (au format précédent, parfois un poste : voir `legacy.ts`). */
    assignment: v.optional(v.string()),
    /** Dépense prévue choisie à la main ; chaîne vide : détachée de toute dépense prévue. */
    planned: v.optional(v.string()),
    exceptional: v.optional(v.boolean()),
    /** Déjà soumise à Gemini. */
    aiReviewed: v.optional(v.boolean()),
    /** Classement issu d'une suggestion Gemini acceptée. */
    aiAccepted: v.optional(v.boolean()),
  }).index('by_user_txId', ['userId', 'txId']),

  imports: defineTable({
    userId: v.id('users'),
    fileName: v.string(),
    importedAt: v.string(),
    bank: v.union(v.literal('boursobank'), v.literal('traderepublic')),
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

  settings: defineTable({ userId: v.id('users'), ...storedSettingsFields }).index('by_user', ['userId']),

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

  messages: defineTable({
    userId: v.id('users'),
    role: v.union(v.literal('user'), v.literal('model')),
    text: v.string(),
    /** Conversation terminée par « Nouvelle conversation » : gardée, mais plus affichée ni envoyée. */
    archived: v.optional(v.boolean()),
  }).index('by_user', ['userId']),
})
