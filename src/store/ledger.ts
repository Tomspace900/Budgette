import { create } from 'zustand'
import { statementFor } from '@/domain/accounts'
import type { LedgerData } from '@/domain/backup'
import { renamed } from '@/domain/labels'
import { decodeCsv, parseBankCsv } from '@/domain/parsers'
import type { AccountId, BalanceCheck, ParsedFile, Transaction } from '@/domain/types'
import { mutate, reportSyncError } from '@/lib/convex'
import { api } from '../../convex/_generated/api'
import { useSettings } from './settings'

export interface ImportRecord {
  id: string
  fileName: string
  importedAt: string
  bank: ParsedFile['bank']
  accounts: AccountId[]
  from: string
  to: string
  added: number
  duplicates: number
  balanceCheck?: BalanceCheck
}

interface LedgerState {
  /** Faux tant que la première synchronisation avec Convex n'est pas arrivée. */
  loaded: boolean
  transactions: Transaction[]
  imports: ImportRecord[]
  closingBalances: Record<AccountId, { amount: number; asOf: string }>
  /** Opérations sorties du budget courant (emménagement, frais d'installation…). */
  exceptionalIds: string[]
  toggleExceptional: (id: string) => void
  /** Libellé choisi et description : absent, inchangé ; `null` ou vide, effacé. */
  name: (id: string, change: { label?: string | null; description?: string | null }) => void
  /** Plusieurs opérations à la fois, en un seul envoi. */
  nameMany: (items: { txId: string; label?: string | null; description?: string | null; named?: boolean }[]) => void
  /** Importe un relevé dans un compte déclaré (`statementFor`) ; lève une erreur lisible s'il ne lui va pas. */
  importFile: (accountId: AccountId, file: File) => Promise<ImportRecord>
  /** Remplace les relevés et annotations du serveur par ceux d'une sauvegarde. */
  restore: (
    data: LedgerData,
    choices: { assignments: Record<string, string>; plannedLinks: Record<string, string>; smoothing: Record<string, number> },
  ) => Promise<void>
}

const balancesOf = (balances: LedgerData['closingBalances']) =>
  Object.entries(balances).map(([account, b]) => ({ account, ...b }))

/**
 * Miroir en mémoire des relevés stockés dans Convex : `ConvexSync` l'alimente,
 * les actions écrivent sur le serveur. Les fichiers CSV sont lus dans le navigateur ;
 * seules les opérations normalisées sont envoyées.
 */
export const useLedger = create<LedgerState>()((set, get) => ({
  loaded: false,
  transactions: [],
  imports: [],
  closingBalances: {},
  exceptionalIds: [],

  toggleExceptional: (id) => {
    const exceptional = !get().exceptionalIds.includes(id)
    // Affichage immédiat ; le serveur confirme ensuite.
    set(({ exceptionalIds }) => ({
      exceptionalIds: exceptional ? [...exceptionalIds, id] : exceptionalIds.filter((x) => x !== id),
    }))
    mutate(api.annotations.setExceptional, { txId: id, exceptional }).catch(reportSyncError)
  },

  name: (id, change) => {
    // Affichage immédiat ; le serveur confirme ensuite.
    set(({ transactions }) => ({ transactions: transactions.map((t) => (t.id === id ? renamed(t, change) : t)) }))
    mutate(api.annotations.name, { txId: id, ...change }).catch(reportSyncError)
  },

  nameMany: (items) => {
    const changes = new Map(items.map(({ txId, named: _named, ...change }) => [txId, change]))
    set(({ transactions }) => ({
      transactions: transactions.map((t) => (changes.has(t.id) ? renamed(t, changes.get(t.id)!) : t)),
    }))
    mutate(api.annotations.nameMany, { items }).catch(reportSyncError)
  },

  importFile: async (accountId, file) => {
    const account = useSettings.getState().accounts?.find((a) => a.id === accountId)
    if (!account) throw new Error('Ce compte n’est plus déclaré.')
    const { file: statement, number } = statementFor(parseBankCsv(decodeCsv(await file.arrayBuffer()), file.name), account)
    const meta = {
      fileName: file.name,
      bank: statement.bank,
      accounts: [account.id],
      from: statement.from,
      to: statement.to,
      balanceCheck: statement.balanceCheck,
    }
    const result = await mutate(api.ledger.importFile, {
      ...meta,
      transactions: statement.transactions,
      closingBalances: Object.entries(statement.closingBalances).map(([id, amount]) => ({ account: id, amount, asOf: statement.to })),
    })
    // Le premier relevé qui donne un numéro le fait connaître au compte ; les suivants le vérifient.
    if (number !== undefined) useSettings.getState().updateAccount(account.id, { number })
    return { id: crypto.randomUUID(), importedAt: new Date().toISOString(), ...meta, ...result }
  },

  restore: async (data, { assignments, plannedLinks, smoothing }) => {
    await mutate(api.ledger.restore, {
      transactions: data.transactions,
      naming: data.naming ?? [],
      closingBalances: balancesOf(data.closingBalances),
      exceptionalIds: data.exceptionalIds,
      assignments: Object.entries(assignments).map(([txId, categoryId]) => ({ txId, categoryId })),
      plannedLinks: Object.entries(plannedLinks).map(([txId, plannedId]) => ({ txId, plannedId })),
      smoothing: Object.entries(smoothing).map(([txId, months]) => ({ txId, months })),
    })
  },
}))
