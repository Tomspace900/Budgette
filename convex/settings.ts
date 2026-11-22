import { type Infer, v } from 'convex/values'
import type { Account } from '../src/domain/accounts'
import {
  DEFAULT_ENVELOPES,
  DEFAULT_GOALS,
  DEFAULT_INCOMES,
  DEFAULT_SETTINGS,
  FALLBACK,
  isRequiredCategory,
  type LineKind,
  referenceIncomeOf,
  type Targets,
  withAccountRules,
  withNewBudget,
  withoutEnvelope,
  withoutLine,
} from '../src/domain/settings'
import type { Doc, Id } from './_generated/dataModel'
import { type MutationCtx, mutation, type QueryCtx, query } from './_generated/server'
import { clearAnnotationChoices } from './annotations'
import { reconcileAll, recomputeBudgetMonthsAndSummaries } from './flows'
import { requireOwner } from './lib'
import { recomputeAllSummaries } from './summaries'
import {
  accountType,
  aspspValidator,
  bank,
  budgetLineKind,
  categoryNature,
  goalType,
  plannedPeriod,
  projectionValidator,
  ruleConditionFields,
  targetFields,
} from './schema'

const targetsValidator = v.object(targetFields)

const accountValidator = v.object({
  id: v.string(),
  bank,
  bankName: v.optional(v.string()),
  aspsp: v.optional(aspspValidator),
  type: accountType,
  name: v.string(),
  number: v.optional(v.string()),
  goal: v.optional(v.string()),
  syncFrom: v.optional(v.string()),
})

const categoryValidator = v.object({
  id: v.string(),
  name: v.string(),
  nature: categoryNature,
  icon: v.optional(v.string()),
  color: v.optional(v.string()),
})

const plannedValidator = v.object({
  id: v.string(),
  name: v.string(),
  period: v.optional(plannedPeriod),
})

const ruleValidator = v.object({
  id: v.string(),
  ...ruleConditionFields,
})

const storedSettingsValidator = v.object({
  livretFloor: v.number(),
  ownerNames: v.array(v.string()),
  accounts: v.array(accountValidator),
  accountRules: v.array(v.string()),
  categories: v.array(categoryValidator),
  envelopes: v.array(v.object({ id: v.string(), name: v.string() })),
  incomes: v.array(v.object({ id: v.string(), name: v.string() })),
  savingsGoals: v.array(v.object({ id: v.string(), name: v.string(), type: goalType })),
  planned: v.array(plannedValidator),
  referenceIncome: v.optional(v.string()),
  rules: v.array(ruleValidator),
  targetHistory: v.array(v.object({ from: v.string(), targets: targetsValidator })),
  projection: projectionValidator,
})

const lineKindPlural = v.union(
  v.literal('planned'),
  v.literal('incomes'),
  v.literal('envelopes'),
  v.literal('goals'),
)

function accountToDomain(doc: Doc<'accounts'>): Account {
  return {
    id: doc.accountId,
    bank: doc.bank,
    type: doc.type,
    name: doc.name,
    ...(doc.bankName !== undefined ? { bankName: doc.bankName } : {}),
    ...(doc.aspsp !== undefined ? { aspsp: doc.aspsp } : {}),
    ...(doc.number !== undefined ? { number: doc.number } : {}),
    ...(doc.goal !== undefined ? { goal: doc.goal } : {}),
    ...(doc.syncFrom !== undefined ? { syncFrom: doc.syncFrom } : {}),
  }
}

/** Comptes déclarés du propriétaire. */
export async function loadAccounts(ctx: QueryCtx, userId: Id<'users'>): Promise<Account[]> {
  const docs = await ctx.db
    .query('accounts')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect()
  return docs.map(accountToDomain)
}

/** Document d'un compte déclaré, par son identifiant. */
export async function loadAccountDoc(ctx: QueryCtx, userId: Id<'users'>, accountId: string) {
  return await ctx.db
    .query('accounts')
    .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('accountId', accountId))
    .unique()
}

/** Noms du titulaire (pour requalifier les virements internes). */
export async function loadOwnerNames(ctx: QueryCtx, userId: Id<'users'>): Promise<string[]> {
  const prefs = await ctx.db
    .query('userPrefs')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique()
  return prefs?.ownerNames ?? []
}

type PersistedSettings = Infer<typeof storedSettingsValidator>

/** Réglages complets du propriétaire, assemblés depuis les 6 tables normalisées ; `null` si base vierge. */
export async function loadStoredSettings(ctx: QueryCtx, userId: Id<'users'>): Promise<PersistedSettings | null> {
  const prefs = await ctx.db
    .query('userPrefs')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique()
  if (!prefs) return null

  const [accountDocs, categoryDocs, lineDocs, budgetDocs, ruleDocs] = await Promise.all([
    ctx.db.query('accounts').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('categories').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('budgetLines').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('budgets').withIndex('by_user_from', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('rules').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
  ])

  const byOrder = <T extends { order: number }>(list: T[]) => [...list].sort((a, b) => a.order - b.order)

  const categories = byOrder(categoryDocs).map((c) => ({
    id: c.categoryId,
    name: c.name,
    nature: c.nature,
    ...(c.icon !== undefined ? { icon: c.icon } : {}),
    ...(c.color !== undefined ? { color: c.color } : {}),
  }))

  const sortedLines = byOrder(lineDocs)
  const planned = sortedLines
    .filter((l) => l.kind === 'planned')
    .map((l) => ({ id: l.lineId, name: l.name, ...(l.period !== undefined ? { period: l.period } : {}) }))
  const envelopes = sortedLines
    .filter((l) => l.kind === 'envelope')
    .map((l) => ({ id: l.lineId, name: l.name }))
  const incomes = sortedLines
    .filter((l) => l.kind === 'income')
    .map((l) => ({ id: l.lineId, name: l.name }))
  const savingsGoals = sortedLines
    .filter((l) => l.kind === 'goal')
    .map((l) => ({ id: l.lineId, name: l.name, type: l.goalType ?? 'savings' }))

  const rules = byOrder(ruleDocs).map((r) => ({
    id: r.ruleId,
    categoryId: r.categoryId,
    ...(r.plannedId !== undefined ? { plannedId: r.plannedId } : {}),
    ...(r.contains !== undefined ? { contains: r.contains } : {}),
    ...(r.amount !== undefined ? { amount: r.amount } : {}),
    ...(r.mcc !== undefined ? { mcc: r.mcc } : {}),
    ...(r.merchant !== undefined ? { merchant: r.merchant } : {}),
    ...(r.account !== undefined ? { account: r.account } : {}),
  }))

  const targetHistory = budgetDocs.map((b) => ({
    from: b.from,
    targets: {
      incomes: b.incomes,
      envelopes: b.envelopes,
      goals: b.goals,
      planned: b.planned,
      parts: b.parts,
      defaultEnvelope: b.defaultEnvelope,
    },
  }))

  return {
    livretFloor: prefs.livretFloor,
    ownerNames: prefs.ownerNames,
    accounts: accountDocs.map(accountToDomain),
    accountRules: accountDocs.filter((a) => a.autoRuleCreated).map((a) => a.accountId),
    categories,
    envelopes,
    incomes,
    savingsGoals,
    planned,
    ...(prefs.referenceIncome !== undefined ? { referenceIncome: prefs.referenceIncome } : {}),
    rules,
    targetHistory,
    projection: prefs.projection,
  }
}

/** Initialise les tables de réglages avec les valeurs par défaut lors de la toute première écriture. */
async function ensureSeeded(ctx: MutationCtx, userId: Id<'users'>): Promise<Doc<'userPrefs'>> {
  const existing = await ctx.db
    .query('userPrefs')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique()
  if (existing) return existing

  const prefsId = await ctx.db.insert('userPrefs', {
    userId,
    livretFloor: DEFAULT_SETTINGS.livretFloor,
    ownerNames: DEFAULT_SETTINGS.ownerNames ?? [],
    referenceIncome: DEFAULT_SETTINGS.referenceIncome,
    projection: DEFAULT_SETTINGS.projection,
  })
  for (const [order, c] of DEFAULT_SETTINGS.categories.entries()) {
    await ctx.db.insert('categories', {
      userId,
      categoryId: c.id,
      name: c.name,
      nature: c.nature ?? 'expense',
      order,
      ...(c.icon !== undefined ? { icon: c.icon } : {}),
      ...(c.color !== undefined ? { color: c.color } : {}),
    })
  }
  for (const [order, e] of DEFAULT_ENVELOPES.entries()) {
    await ctx.db.insert('budgetLines', { userId, lineId: e.id, kind: 'envelope', name: e.name, order })
  }
  for (const [order, i] of DEFAULT_INCOMES.entries()) {
    await ctx.db.insert('budgetLines', { userId, lineId: i.id, kind: 'income', name: i.name, order })
  }
  for (const [order, g] of DEFAULT_GOALS.entries()) {
    await ctx.db.insert('budgetLines', { userId, lineId: g.id, kind: 'goal', name: g.name, order, goalType: g.type })
  }
  for (const h of DEFAULT_SETTINGS.targetHistory) {
    await ctx.db.insert('budgets', { userId, from: h.from, ...h.targets })
  }
  return (await ctx.db.get(prefsId))!
}

/** Supprime les lignes de budget qu'aucun budget ne porte plus, et nettoie leurs références. */
async function pruneUnusedLines(ctx: MutationCtx, userId: Id<'users'>): Promise<void> {
  const [budgetDocs, lineDocs, prefs] = await Promise.all([
    ctx.db.query('budgets').withIndex('by_user_from', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('budgetLines').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('userPrefs').withIndex('by_user', (q) => q.eq('userId', userId)).unique(),
  ])

  const used = (kind: LineKind) => new Set(budgetDocs.flatMap((b) => Object.keys(b[kind])))
  const usedPlanned = used('planned')
  const usedIncomes = used('incomes')
  const usedGoals = used('goals')
  const usedEnvelopes = used('envelopes')

  const envelopes = lineDocs.filter((l) => l.kind === 'envelope')
  const keptEnvelopes = envelopes.filter((l) => usedEnvelopes.has(l.lineId))
  // Il reste toujours au moins une enveloppe.
  const envelopesToDelete = keptEnvelopes.length > 0 ? envelopes.filter((l) => !usedEnvelopes.has(l.lineId)) : []

  const goneLines = [
    ...lineDocs.filter((l) => l.kind === 'planned' && !usedPlanned.has(l.lineId)),
    ...lineDocs.filter((l) => l.kind === 'income' && !usedIncomes.has(l.lineId)),
    ...lineDocs.filter((l) => l.kind === 'goal' && !usedGoals.has(l.lineId)),
  ]
  if (goneLines.length === 0 && envelopesToDelete.length === 0) return

  for (const line of [...goneLines, ...envelopesToDelete]) await ctx.db.delete(line._id)

  const goneIds = new Set(goneLines.map((l) => l.lineId))
  if (goneIds.size > 0) {
    const [rules, accounts] = await Promise.all([
      ctx.db.query('rules').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
      ctx.db.query('accounts').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
    ])
    for (const r of rules) {
      if (r.plannedId !== undefined && goneIds.has(r.plannedId)) {
        await ctx.db.patch(r._id, { plannedId: undefined })
      }
    }
    for (const a of accounts) {
      if (a.goal !== undefined && goneIds.has(a.goal)) {
        await ctx.db.patch(a._id, { goal: undefined })
      }
    }
    for (const id of goneIds) {
      await clearAnnotationChoices(ctx, userId, 'planned', id)
    }
    if (prefs) {
      const remainingIncomes = lineDocs
        .filter((l) => l.kind === 'income' && !goneIds.has(l.lineId))
        .sort((a, b) => a.order - b.order)
        .map((l) => ({ id: l.lineId, name: l.name }))
      const nextRef = referenceIncomeOf({ incomes: remainingIncomes, referenceIncome: prefs.referenceIncome })
      if (nextRef !== prefs.referenceIncome) {
        await ctx.db.patch(prefs._id, { referenceIncome: nextRef })
      }
    }
  }
}

/** Réglages du budget, ou `null` tant que rien n'a été modifié (l'app utilise alors ses valeurs par défaut). */
export const get = query({
  args: {},
  returns: v.union(storedSettingsValidator, v.null()),
  handler: async (ctx) => loadStoredSettings(ctx, await requireOwner(ctx)),
})

// --- Préférences (userPrefs) ---

export const setLivretFloor = mutation({
  args: { amount: v.number() },
  returns: v.null(),
  handler: async (ctx, { amount }) => {
    const userId = await requireOwner(ctx)
    const prefs = await ensureSeeded(ctx, userId)
    await ctx.db.patch(prefs._id, { livretFloor: amount })
    return null
  },
})

export const setOwnerNames = mutation({
  args: { ownerNames: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, { ownerNames }) => {
    const userId = await requireOwner(ctx)
    const prefs = await ensureSeeded(ctx, userId)
    await ctx.db.patch(prefs._id, { ownerNames })
    await reconcileAll(ctx, userId)
    return null
  },
})

export const setReferenceIncome = mutation({
  args: { referenceIncome: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { referenceIncome }) => {
    const userId = await requireOwner(ctx)
    const prefs = await ensureSeeded(ctx, userId)
    await ctx.db.patch(prefs._id, { referenceIncome })
    await recomputeBudgetMonthsAndSummaries(ctx, userId)
    return null
  },
})

export const setProjection = mutation({
  args: {
    patch: v.object({
      annualRate: v.optional(v.number()),
      years: v.optional(v.number()),
      peaValue: v.optional(v.union(v.number(), v.null())),
      peaOpening: v.optional(v.number()),
    }),
  },
  returns: v.null(),
  handler: async (ctx, { patch }) => {
    const userId = await requireOwner(ctx)
    const prefs = await ensureSeeded(ctx, userId)
    await ctx.db.patch(prefs._id, { projection: { ...prefs.projection, ...patch } })
    return null
  },
})

// --- Comptes (accounts) ---

export const addAccount = mutation({
  args: {
    id: v.string(),
    bank,
    bankName: v.optional(v.string()),
    aspsp: v.optional(aspspValidator),
    type: accountType,
    name: v.string(),
    number: v.optional(v.string()),
    goal: v.optional(v.string()),
    syncFrom: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { id, ...fields }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const existing = await loadAccountDoc(ctx, userId, id)
    if (!existing) {
      await ctx.db.insert('accounts', { userId, accountId: id, ...fields, autoRuleCreated: false })
    }
    return null
  },
})

export const updateAccount = mutation({
  args: {
    id: v.string(),
    patch: v.object({
      name: v.optional(v.string()),
      type: v.optional(accountType),
      bankName: v.optional(v.union(v.string(), v.null())),
      aspsp: v.optional(v.union(aspspValidator, v.null())),
      number: v.optional(v.union(v.string(), v.null())),
      goal: v.optional(v.union(v.string(), v.null())),
    }),
  },
  returns: v.null(),
  handler: async (ctx, { id, patch }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const doc = await loadAccountDoc(ctx, userId, id)
    if (!doc) return null
    await ctx.db.patch(doc._id, {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.type !== undefined ? { type: patch.type } : {}),
      ...(patch.bankName !== undefined ? { bankName: patch.bankName ?? undefined } : {}),
      ...(patch.aspsp !== undefined ? { aspsp: patch.aspsp ?? undefined } : {}),
      ...(patch.number !== undefined ? { number: patch.number ?? undefined } : {}),
      ...(patch.goal !== undefined ? { goal: patch.goal ?? undefined } : {}),
    })
    if (patch.type !== undefined || patch.number !== undefined) await reconcileAll(ctx, userId)
    else if (patch.goal !== undefined) await recomputeAllSummaries(ctx, userId)
    return null
  },
})

export const removeAccount = mutation({
  args: { id: v.string() },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const doc = await loadAccountDoc(ctx, userId, id)
    if (doc) await ctx.db.delete(doc._id)
    const accountRules = await ctx.db
      .query('rules')
      .withIndex('by_user_account', (q) => q.eq('userId', userId).eq('account', id))
      .collect()
    for (const rule of accountRules) await ctx.db.delete(rule._id)
    await reconcileAll(ctx, userId)
    return null
  },
})

// --- Catégories (categories) ---

export const addCategory = mutation({
  args: { id: v.string(), name: v.string() },
  returns: v.null(),
  handler: async (ctx, { id, name }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const existing = await ctx.db
      .query('categories')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    if (existing.some((c) => c.categoryId === id)) return null
    const sorted = [...existing].sort((a, b) => a.order - b.order)
    const fallbackIdx = sorted.findIndex((c) => c.categoryId === FALLBACK)
    const insertAt = fallbackIdx === -1 ? sorted.length : fallbackIdx
    const insertOrder = fallbackIdx === -1 ? (sorted.at(-1)?.order ?? -1) + 1 : sorted[fallbackIdx].order
    for (let i = insertAt; i < sorted.length; i++) {
      await ctx.db.patch(sorted[i]._id, { order: sorted[i].order + 1 })
    }
    await ctx.db.insert('categories', { userId, categoryId: id, name, nature: 'expense', order: insertOrder })
    return null
  },
})

export const updateCategory = mutation({
  args: {
    id: v.string(),
    patch: v.object({
      name: v.optional(v.string()),
      icon: v.optional(v.union(v.string(), v.null())),
      color: v.optional(v.union(v.string(), v.null())),
      nature: v.optional(categoryNature),
    }),
  },
  returns: v.null(),
  handler: async (ctx, { id, patch }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const doc = await ctx.db
      .query('categories')
      .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('categoryId', id))
      .unique()
    if (!doc) return null
    await ctx.db.patch(doc._id, {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.icon !== undefined ? { icon: patch.icon ?? undefined } : {}),
      ...(patch.color !== undefined ? { color: patch.color ?? undefined } : {}),
      ...(patch.nature !== undefined && !isRequiredCategory(id) ? { nature: patch.nature } : {}),
    })
    if (patch.nature !== undefined && !isRequiredCategory(id)) await recomputeBudgetMonthsAndSummaries(ctx, userId)
    return null
  },
})

export const removeCategory = mutation({
  args: { id: v.string() },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (isRequiredCategory(id)) return null
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const doc = await ctx.db
      .query('categories')
      .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('categoryId', id))
      .unique()
    if (doc) await ctx.db.delete(doc._id)

    const rules = await ctx.db
      .query('rules')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    for (const r of rules) {
      if (r.categoryId !== id) continue
      if (r.plannedId) await ctx.db.patch(r._id, { categoryId: FALLBACK })
      else await ctx.db.delete(r._id)
    }

    const budgets = await ctx.db
      .query('budgets')
      .withIndex('by_user_from', (q) => q.eq('userId', userId))
      .collect()
    for (const b of budgets) {
      if (!(id in b.parts)) continue
      const { [id]: _, ...parts } = b.parts
      await ctx.db.patch(b._id, { parts })
    }

    await clearAnnotationChoices(ctx, userId, 'category', id)
    await recomputeBudgetMonthsAndSummaries(ctx, userId)
    return null
  },
})

// --- Lignes budgétaires (budgetLines) ---

export const addBudgetLine = mutation({
  args: {
    id: v.string(),
    kind: budgetLineKind,
    name: v.string(),
    period: v.optional(plannedPeriod),
    goalType: v.optional(goalType),
  },
  returns: v.null(),
  handler: async (ctx, { id, kind, name, period, goalType: gType }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const existing = await ctx.db
      .query('budgetLines')
      .withIndex('by_user_kind', (q) => q.eq('userId', userId).eq('kind', kind))
      .collect()
    if (existing.some((l) => l.lineId === id)) return null
    const maxOrder = existing.reduce((max, l) => Math.max(max, l.order), -1)
    await ctx.db.insert('budgetLines', {
      userId,
      lineId: id,
      kind,
      name,
      order: maxOrder + 1,
      ...(period !== undefined ? { period } : {}),
      ...(gType !== undefined ? { goalType: gType } : {}),
    })
    return null
  },
})

export const updateBudgetLine = mutation({
  args: {
    id: v.string(),
    patch: v.object({
      name: v.optional(v.string()),
      period: v.optional(plannedPeriod),
    }),
  },
  returns: v.null(),
  handler: async (ctx, { id, patch }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const doc = await ctx.db
      .query('budgetLines')
      .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('lineId', id))
      .unique()
    if (!doc) return null
    await ctx.db.patch(doc._id, {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.period !== undefined ? { period: patch.period } : {}),
    })
    if (patch.period !== undefined) await recomputeAllSummaries(ctx, userId)
    return null
  },
})

export const setPlannedPeriod = mutation({
  args: { id: v.string(), period: plannedPeriod },
  returns: v.null(),
  handler: async (ctx, { id, period }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const doc = await ctx.db
      .query('budgetLines')
      .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('lineId', id))
      .unique()
    if (!doc || doc.kind !== 'planned' || (doc.period ?? 'monthly') === period) return null
    await ctx.db.patch(doc._id, { period })
    const convert = (amount: number) => (period === 'yearly' ? amount * 12 : Math.round(amount / 12))
    const budgets = await ctx.db
      .query('budgets')
      .withIndex('by_user_from', (q) => q.eq('userId', userId))
      .collect()
    for (const b of budgets) {
      if (b.planned[id] === undefined) continue
      await ctx.db.patch(b._id, { planned: { ...b.planned, [id]: convert(b.planned[id]) } })
    }
    await recomputeAllSummaries(ctx, userId)
    return null
  },
})

// --- Règles (rules) ---

/** Insère une règle en tête pour `userId` et recalcule les mois budgétaires et résumés. */
export async function insertRuleForUser(
  ctx: MutationCtx,
  userId: Id<'users'>,
  id: string,
  fields: {
    categoryId: string
    plannedId?: string
    contains?: string
    amount?: number
    mcc?: string[]
    merchant?: string
    account?: string
  },
): Promise<boolean> {
  await ensureSeeded(ctx, userId)
  const existing = await ctx.db
    .query('rules')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect()
  if (existing.some((r) => r.ruleId === id)) return false
  const minOrder = existing.reduce((min, r) => Math.min(min, r.order), 0)
  await ctx.db.insert('rules', { userId, ruleId: id, order: minOrder - 1, ...fields })
  await recomputeBudgetMonthsAndSummaries(ctx, userId)
  return true
}

export const addRule = mutation({
  args: { id: v.string(), ...ruleConditionFields },
  returns: v.null(),
  handler: async (ctx, { id, ...fields }) => {
    await insertRuleForUser(ctx, await requireOwner(ctx), id, fields)
    return null
  },
})

export const updateRule = mutation({
  args: { id: v.string(), rule: v.object(ruleConditionFields) },
  returns: v.null(),
  handler: async (ctx, { id, rule }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const doc = await ctx.db
      .query('rules')
      .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('ruleId', id))
      .unique()
    if (!doc) return null
    await ctx.db.replace(doc._id, { userId, ruleId: id, order: doc.order, ...rule })
    await recomputeBudgetMonthsAndSummaries(ctx, userId)
    return null
  },
})

export const removeRule = mutation({
  args: { id: v.string() },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const doc = await ctx.db
      .query('rules')
      .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('ruleId', id))
      .unique()
    if (doc) {
      await ctx.db.delete(doc._id)
      await recomputeBudgetMonthsAndSummaries(ctx, userId)
    }
    return null
  },
})

export const ensureAccountRules = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const stored = await loadStoredSettings(ctx, userId)
    if (!stored) return null
    const next = withAccountRules(stored)
    if (!next) return null

    const existingRules = await ctx.db
      .query('rules')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    const knownRuleIds = new Set(existingRules.map((r) => r.ruleId))
    const added = next.rules.filter((r) => !knownRuleIds.has(r.id))
    const minOrder = existingRules.reduce((min, r) => Math.min(min, r.order), 0)
    for (const [i, r] of added.entries()) {
      const { id, ...fields } = r
      await ctx.db.insert('rules', { userId, ruleId: id, order: minOrder - added.length + i, ...fields })
    }

    const done = new Set(next.accountRules ?? [])
    const accountDocs = await ctx.db
      .query('accounts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    for (const doc of accountDocs) {
      if (!doc.autoRuleCreated && done.has(doc.accountId)) {
        await ctx.db.patch(doc._id, { autoRuleCreated: true })
      }
    }
    if (added.length > 0) await recomputeBudgetMonthsAndSummaries(ctx, userId)
    return null
  },
})

// --- Budgets (budgets) ---

export const setTargets = mutation({
  args: { from: v.string(), targets: targetsValidator },
  returns: v.null(),
  handler: async (ctx, { from, targets }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const existing = await ctx.db
      .query('budgets')
      .withIndex('by_user_from', (q) => q.eq('userId', userId).eq('from', from))
      .unique()
    if (existing) await ctx.db.replace(existing._id, { userId, from, ...targets })
    else await ctx.db.insert('budgets', { userId, from, ...targets })
    await recomputeAllSummaries(ctx, userId, from)
    return null
  },
})

export const addBudget = mutation({
  args: { from: v.string(), copy: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { from, copy }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const docs = await ctx.db
      .query('budgets')
      .withIndex('by_user_from', (q) => q.eq('userId', userId))
      .collect()
    const history = docs.map((b) => ({
      from: b.from,
      targets: {
        incomes: b.incomes,
        envelopes: b.envelopes,
        goals: b.goals,
        planned: b.planned,
        parts: b.parts,
        defaultEnvelope: b.defaultEnvelope,
      },
    }))
    const next = withNewBudget(history, from, copy)
    const created = next.find((h) => h.from === from)
    if (created && !docs.some((d) => d.from === from)) {
      await ctx.db.insert('budgets', { userId, from, ...created.targets })
      await recomputeAllSummaries(ctx, userId, from)
    }
    return null
  },
})

export const moveBudget = mutation({
  args: { from: v.string(), to: v.string() },
  returns: v.null(),
  handler: async (ctx, { from, to }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const [source, dest] = await Promise.all([
      ctx.db.query('budgets').withIndex('by_user_from', (q) => q.eq('userId', userId).eq('from', from)).unique(),
      ctx.db.query('budgets').withIndex('by_user_from', (q) => q.eq('userId', userId).eq('from', to)).unique(),
    ])
    if (!source || dest) return null
    await ctx.db.patch(source._id, { from: to })
    await recomputeAllSummaries(ctx, userId, from < to ? from : to)
    return null
  },
})

export const removeBudget = mutation({
  args: { from: v.string() },
  returns: v.null(),
  handler: async (ctx, { from }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const doc = await ctx.db
      .query('budgets')
      .withIndex('by_user_from', (q) => q.eq('userId', userId).eq('from', from))
      .unique()
    if (doc) await ctx.db.delete(doc._id)
    await pruneUnusedLines(ctx, userId)
    await recomputeAllSummaries(ctx, userId, from)
    return null
  },
})

export const removeLine = mutation({
  args: { kind: lineKindPlural, id: v.string(), from: v.string() },
  returns: v.null(),
  handler: async (ctx, { kind, id, from }) => {
    const userId = await requireOwner(ctx)
    await ensureSeeded(ctx, userId)
    const doc = await ctx.db
      .query('budgets')
      .withIndex('by_user_from', (q) => q.eq('userId', userId).eq('from', from))
      .unique()
    if (doc) {
      const current: Targets = {
        incomes: doc.incomes,
        envelopes: doc.envelopes,
        goals: doc.goals,
        planned: doc.planned,
        parts: doc.parts,
        defaultEnvelope: doc.defaultEnvelope,
      }
      const next = kind === 'envelopes' ? withoutEnvelope(current, id) : withoutLine(current, kind, id)
      await ctx.db.replace(doc._id, { userId, from, ...next })
    }
    await pruneUnusedLines(ctx, userId)
    await recomputeAllSummaries(ctx, userId, from)
    return null
  },
})

// --- Restauration complète (annulation globale et import de sauvegarde) ---

export const restore = mutation({
  args: { settings: storedSettingsValidator },
  returns: v.null(),
  handler: async (ctx, { settings }) => {
    const userId = await requireOwner(ctx)

    // Efface l'existant sur les 6 tables.
    const [prefs, accounts, categories, lines, budgets, rules] = await Promise.all([
      ctx.db.query('userPrefs').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
      ctx.db.query('accounts').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
      ctx.db.query('categories').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
      ctx.db.query('budgetLines').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
      ctx.db.query('budgets').withIndex('by_user_from', (q) => q.eq('userId', userId)).collect(),
      ctx.db.query('rules').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
    ])
    for (const doc of [...prefs, ...accounts, ...categories, ...lines, ...budgets, ...rules]) {
      await ctx.db.delete(doc._id)
    }

    await ctx.db.insert('userPrefs', {
      userId,
      livretFloor: settings.livretFloor,
      ownerNames: settings.ownerNames,
      ...(settings.referenceIncome !== undefined ? { referenceIncome: settings.referenceIncome } : {}),
      projection: settings.projection,
    })

    const autoRuleSet = new Set(settings.accountRules)
    for (const a of settings.accounts) {
      const { id, ...fields } = a
      await ctx.db.insert('accounts', { userId, accountId: id, ...fields, autoRuleCreated: autoRuleSet.has(id) })
    }

    for (const [order, c] of settings.categories.entries()) {
      const { id, ...fields } = c
      await ctx.db.insert('categories', { userId, categoryId: id, order, ...fields })
    }

    for (const [order, p] of settings.planned.entries()) {
      await ctx.db.insert('budgetLines', {
        userId,
        lineId: p.id,
        kind: 'planned',
        name: p.name,
        order,
        ...(p.period !== undefined ? { period: p.period } : {}),
      })
    }
    for (const [order, e] of settings.envelopes.entries()) {
      await ctx.db.insert('budgetLines', { userId, lineId: e.id, kind: 'envelope', name: e.name, order })
    }
    for (const [order, i] of settings.incomes.entries()) {
      await ctx.db.insert('budgetLines', { userId, lineId: i.id, kind: 'income', name: i.name, order })
    }
    for (const [order, g] of settings.savingsGoals.entries()) {
      await ctx.db.insert('budgetLines', {
        userId,
        lineId: g.id,
        kind: 'goal',
        name: g.name,
        order,
        goalType: g.type,
      })
    }

    for (const h of settings.targetHistory) {
      await ctx.db.insert('budgets', { userId, from: h.from, ...h.targets })
    }

    for (const [order, r] of settings.rules.entries()) {
      const { id, ...fields } = r
      await ctx.db.insert('rules', { userId, ruleId: id, order, ...fields })
    }

    await reconcileAll(ctx, userId, { updateSuperseded: true, updateBudgetMonths: true })
    return null
  },
})
