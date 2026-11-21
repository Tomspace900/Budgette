import { Download, Save, Upload } from 'lucide-react'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { AccountsSection, type ImportStatement } from '@/features/settings/AccountsSection'
import { exportTransactionsCsv, restoreBackup, saveBackup } from '@/lib/dataActions'
import { confirm } from '@/store/confirm'
import { useLedger } from '@/store/ledger'
import { toast } from '@/store/toast'

/** Premier lancement, sans aucune opération : déclarer ses comptes et y importer, ou restaurer. */
export function ImportView({ onImport }: { onImport: ImportStatement }) {
  return (
    <div className="space-y-8">
      <AccountsSection onImport={onImport} />
      <BackupSection />
    </div>
  )
}

/** Sauvegarde complète, restauration et export CSV. */
export function BackupSection() {
  const count = useLedger((s) => s.monthSummaries.reduce((n, m) => n + m.txCount, 0))
  const backupInput = useRef<HTMLInputElement>(null)
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-medium">Sauvegarde et export</h2>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" disabled={count === 0} onClick={() => void saveBackup()}>
          <Save /> Enregistrer une sauvegarde
        </Button>
        <Button variant="secondary" size="sm" onClick={() => backupInput.current?.click()}>
          <Upload /> Restaurer une sauvegarde
        </Button>
        <Button variant="ghost" size="sm" disabled={count === 0} onClick={() => void exportTransactionsCsv()}>
          <Download /> Exporter les opérations en CSV
        </Button>
      </div>
      <input
        ref={backupInput}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          if (
            count > 0 &&
            !(await confirm({
              title: 'Restaurer cette sauvegarde ?',
              description: 'Elle remplace les relevés et réglages actuels, sur tous vos appareils.',
              confirmLabel: 'Restaurer',
            }))
          ) {
            return
          }
          try {
            const restoredCount = await restoreBackup(file)
            toast(`Sauvegarde restaurée : ${restoredCount} opérations.`)
          } catch (error) {
            toast(error instanceof Error ? error.message : String(error), { tone: 'error' })
          }
        }}
      />
    </section>
  )
}
