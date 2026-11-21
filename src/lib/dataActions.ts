import { buildBackup, parseBackup } from '@/domain/backup'
import { buildTransactionsCsv } from '@/domain/exportCsv'
import { todayIso } from '@/domain/pace'
import type { Settings } from '@/domain/settings'
import { fetchQuery, isDemo } from '@/lib/convex'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { restoreStoredSettings, useSettings } from '@/store/settings'
import { api } from '../../convex/_generated/api'
import { downloadText } from './download'

async function loadFullExport(): Promise<{
  transactions: ReturnType<typeof useLedger.getState>['transactions']
  exceptionalIds: string[]
  settings: Settings
}> {
  const settings = useSettings.getState()
  if (isDemo) {
    const { transactions, exceptionalIds } = useLedger.getState()
    return { transactions, exceptionalIds, settings }
  }
  const data = await fetchQuery(api.ledger.exportAll, {})
  const exceptionalIds = data.annotations.filter((a) => a.exceptional).map((a) => a.txId)
  const assignments = Object.fromEntries(data.annotations.flatMap((a) => (a.assignment ? [[a.txId, a.assignment]] : [])))
  const plannedLinks = Object.fromEntries(data.annotations.flatMap((a) => (a.planned !== undefined ? [[a.txId, a.planned]] : [])))
  const smoothing = Object.fromEntries(data.annotations.flatMap((a) => (a.smoothMonths !== undefined ? [[a.txId, a.smoothMonths]] : [])))
  return {
    transactions: data.transactions,
    exceptionalIds,
    settings: { ...settings, assignments, plannedLinks, smoothing },
  }
}

/** Télécharge les opérations classées ; `month` limite l'export à un mois budgétaire. */
export async function exportTransactionsCsv(month?: string): Promise<void> {
  const { transactions, exceptionalIds, settings } = await loadFullExport()
  const list = month ? transactions.filter((t) => t.budgetMonth === month) : transactions
  const csv = buildTransactionsCsv(list, settings, new Set(exceptionalIds))
  downloadText(`budgette-operations-${month ?? 'tout'}.csv`, csv, 'text/csv;charset=utf-8')
}

export async function saveBackup(): Promise<void> {
  const { transactions, exceptionalIds, settings } = await loadFullExport()
  const { imports, closingBalances } = useLedger.getState()
  const backup = buildBackup({ transactions, imports, closingBalances, exceptionalIds }, settings, new Date())
  downloadText(`budgette-sauvegarde-${todayIso()}.json`, JSON.stringify(backup), 'application/json')
}

/** Remplace relevés, annotations et réglages par ceux de la sauvegarde. Lève une erreur si le fichier est invalide. */
export async function restoreBackup(file: File): Promise<number> {
  const { ledger, settings } = parseBackup(await file.text())
  const { assignments, plannedLinks, smoothing, ...rest } = settings
  await useLedger.getState().restore(ledger, { assignments, plannedLinks, smoothing })
  await restoreStoredSettings(rest)
  useAi.getState().setSuggestions([])
  return ledger.transactions.length
}
