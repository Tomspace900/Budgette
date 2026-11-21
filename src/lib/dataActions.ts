import { buildBackup, parseBackup } from '@/domain/backup'
import { buildTransactionsCsv } from '@/domain/exportCsv'
import { todayIso } from '@/domain/pace'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { restoreStoredSettings, useSettings } from '@/store/settings'
import { downloadText } from './download'

/** Télécharge les opérations classées ; `month` limite l'export à un mois budgétaire. */
export function exportTransactionsCsv(month?: string): void {
  const { transactions, exceptionalIds } = useLedger.getState()
  const list = month ? transactions.filter((t) => t.budgetMonth === month) : transactions
  const csv = buildTransactionsCsv(list, useSettings.getState(), new Set(exceptionalIds))
  downloadText(`budgette-operations-${month ?? 'tout'}.csv`, csv, 'text/csv;charset=utf-8')
}

export function saveBackup(): void {
  const backup = buildBackup(useLedger.getState(), useSettings.getState(), new Date())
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
