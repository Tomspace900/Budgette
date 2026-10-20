import { create } from 'zustand'
import { attachAccounts, declaredAccount } from '@/domain/accounts'
import type { LedgerData } from '@/domain/backup'
import { renamed } from '@/domain/labels'
import { decodeCsv, parseBankCsv } from '@/domain/parsers'
import type { AccountId, BalanceCheck, ParsedFile, Transaction } from '@/domain/types'
import { mutate, reportSyncError } from '@/lib/convex'
import { api } from '../../convex/_generated/api'
import { askAccounts } from './accountPrompt'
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

export interface ImportFailure {
  fileName: string
  error: string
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
  importFiles: (files: File[]) => Promise<{ records: ImportRecord[]; failures: ImportFailure[] }>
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

  importFiles: async (files) => {
    const records: ImportRecord[] = []
    const failures: ImportFailure[] = []
    for (const file of files) {
      try {
        const parsed = parseBankCsv(decodeCsv(await file.arrayBuffer()), file.name)
        // Chaque compte du relevé va au compte déclaré de même banque et même numéro ; un compte
        // inconnu arrête l'import du fichier tant qu'on ne l'a pas rattaché ou déclaré.
        const ids = new Map<string, AccountId>()
        const unknown = parsed.accounts.filter((s) => {
          const account = declaredAccount(s, useSettings.getState().accounts ?? [])
          if (account) ids.set(s.key, account.id)
          return !account
        })
        if (unknown.length > 0) {
          const answer = await askAccounts({ fileName: file.name, unknown, accounts: useSettings.getState().accounts ?? [] })
          if (answer === null) continue
          const { addAccount, updateAccount } = useSettings.getState()
          for (const choice of answer) {
            if ('declare' in choice) {
              ids.set(choice.key, addAccount(choice.declare))
              continue
            }
            // Le compte choisi prend le numéro du relevé : le prochain import le retrouve seul.
            const number = unknown.find((s) => s.key === choice.key)?.number
            if (number !== undefined) updateAccount(choice.account, { number })
            ids.set(choice.key, choice.account)
          }
        }
        const assigned = attachAccounts(parsed, ids)
        const meta = {
          fileName: file.name,
          bank: parsed.bank,
          accounts: assigned.accountIds,
          from: parsed.from,
          to: parsed.to,
          balanceCheck: parsed.balanceCheck,
        }
        const result = await mutate(api.ledger.importFile, {
          ...meta,
          transactions: assigned.transactions,
          closingBalances: Object.entries(assigned.closingBalances).map(([account, amount]) => ({
            account,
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
