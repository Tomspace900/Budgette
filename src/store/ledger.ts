import { create } from 'zustand'
import type { LedgerData } from '@/domain/backup'
import { decodeCsv, parseBankCsv } from '@/domain/parsers'
import type { AccountId, BalanceCheck, ParsedFile, Transaction } from '@/domain/types'
import { convex, reportSyncError } from '@/lib/convex'
import { api } from '../../convex/_generated/api'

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

export interface ImportFailure {
  fileName: string
  error: string
}

interface LedgerState {
  /** Faux tant que la première synchronisation avec Convex n'est pas arrivée. */
  loaded: boolean
  transactions: Transaction[]
  imports: ImportRecord[]
  closingBalances: Partial<Record<AccountId, { amount: number; asOf: string }>>
  /** Opérations sorties du budget courant (emménagement, frais d'installation…). */
  exceptionalIds: string[]
  toggleExceptional: (id: string) => void
  importFiles: (files: File[]) => Promise<{ records: ImportRecord[]; failures: ImportFailure[] }>
  /** Remplace les relevés et annotations du serveur par ceux d'une sauvegarde. */
  restore: (data: LedgerData, assignments: Record<string, string>) => Promise<void>
  clear: () => void
}

const balancesOf = (balances: LedgerData['closingBalances']) =>
  Object.entries(balances).map(([account, b]) => ({ account: account as AccountId, ...b }))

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
    convex.mutation(api.annotations.setExceptional, { txId: id, exceptional }).catch(reportSyncError)
  },

  importFiles: async (files) => {
    const records: ImportRecord[] = []
    const failures: ImportFailure[] = []
    for (const file of files) {
      try {
        const parsed = parseBankCsv(decodeCsv(await file.arrayBuffer()))
        const meta = {
          fileName: file.name,
          bank: parsed.bank,
          accounts: parsed.accounts,
          from: parsed.from,
          to: parsed.to,
          balanceCheck: parsed.balanceCheck,
        }
        const result = await convex.mutation(api.ledger.importFile, {
          ...meta,
          transactions: parsed.transactions,
          closingBalances: Object.entries(parsed.closingBalances).map(([account, amount]) => ({
            account: account as AccountId,
            amount,
            asOf: parsed.to,
          })),
        })
        records.push({ id: crypto.randomUUID(), importedAt: new Date().toISOString(), ...meta, ...result })
      } catch (e) {
        failures.push({ fileName: file.name, error: e instanceof Error ? e.message : String(e) })
      }
    }
    return { records, failures }
  },

  restore: async (data, assignments) => {
    await convex.mutation(api.ledger.restore, {
      transactions: data.transactions,
      closingBalances: balancesOf(data.closingBalances),
      exceptionalIds: data.exceptionalIds,
      assignments,
    })
  },

  clear: () => {
    set({ transactions: [], imports: [], closingBalances: {} })
    convex.mutation(api.ledger.clear, {}).catch(reportSyncError)
  },
}))
