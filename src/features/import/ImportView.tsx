import { CircleAlert, CircleCheck, Download, FileUp, Save, Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ACCOUNTS } from '@/domain/accounts'
import { exportTransactionsCsv, restoreBackup, saveBackup } from '@/lib/dataActions'
import { cn } from '@/lib/utils'
import { type ImportFailure, type ImportRecord, useLedger } from '@/store/ledger'

const BANK_NAME = { boursobank: 'BoursoBank', traderepublic: 'Trade Republic' }

interface ImportViewProps {
  failures: ImportFailure[]
  onFiles: (files: File[]) => void
}

export function ImportView({ failures, onFiles }: ImportViewProps) {
  const imports = useLedger((s) => s.imports)
  const count = useLedger((s) => s.transactions.length)
  const clear = useLedger((s) => s.clear)
  const input = useRef<HTMLInputElement>(null)
  const backupInput = useRef<HTMLInputElement>(null)
  const [restored, setRestored] = useState<{ error: boolean; text: string } | null>(null)

  return (
    <div className="space-y-6">
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="flex w-full flex-col items-center gap-3 rounded-xl border border-dashed bg-card px-6 py-12 text-center transition-colors hover:border-ring hover:bg-accent"
      >
        <FileUp className="size-6 text-muted-foreground" aria-hidden />
        <span className="text-sm font-medium">Déposez vos exports CSV ici</span>
        <span className="max-w-sm text-xs text-muted-foreground">
          BoursoBank, Livret A et Trade Republic sont reconnus automatiquement. Le fichier est lu
          ici ; seules ses opérations sont enregistrées dans votre espace.
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        multiple
        hidden
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />

      {failures.map((f) => (
        <div
          key={f.fileName}
          role="alert"
          className="flex gap-3 rounded-xl border border-loss/30 bg-loss/5 p-4 text-sm"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-loss" aria-hidden />
          <div className="min-w-0">
            <p className="truncate font-medium">{f.fileName}</p>
            <p className="mt-1 text-muted-foreground">{f.error}</p>
          </div>
        </div>
      ))}

      {imports.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium">
              Imports <span className="num text-muted-foreground">· {count} opérations</span>
            </h2>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => {
                if (window.confirm('Effacer tous les relevés importés, sur tous vos appareils ? Vos classements sont conservés.')) clear()
              }}
            >
              <Trash2 /> Tout effacer
            </Button>
          </div>
          <ul className="divide-y rounded-xl border bg-card">
            {imports.map((record) => (
              <ImportRow key={record.id} record={record} />
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-medium">Sauvegarde et export</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Vos relevés sont synchronisés entre vos appareils. Une sauvegarde en garde une copie
            hors ligne ; la clé Gemini n'y figure jamais.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" disabled={count === 0} onClick={saveBackup}>
            <Save /> Enregistrer une sauvegarde
          </Button>
          <Button variant="secondary" size="sm" onClick={() => backupInput.current?.click()}>
            <Upload /> Restaurer une sauvegarde
          </Button>
          <Button variant="ghost" size="sm" disabled={count === 0} onClick={() => exportTransactionsCsv()}>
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
            if (count > 0 && !window.confirm('Restaurer cette sauvegarde remplace les relevés et réglages actuels. Continuer ?')) return
            try {
              const restoredCount = await restoreBackup(file)
              setRestored({ error: false, text: `Sauvegarde restaurée : ${restoredCount} opérations.` })
            } catch (error) {
              setRestored({ error: true, text: error instanceof Error ? error.message : String(error) })
            }
          }}
        />
        {restored && (
          <p role="status" className={cn('text-xs', restored.error ? 'text-loss' : 'text-gain')}>
            {restored.text}
          </p>
        )}
      </section>
    </div>
  )
}

function ImportRow({ record }: { record: ImportRecord }) {
  const check = record.balanceCheck
  return (
    <li className="space-y-1.5 px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium">
          {BANK_NAME[record.bank]}
          <span className="font-normal text-muted-foreground">
            {' · '}
            {record.accounts.map((a) => ACCOUNTS[a].short).join(', ')}
          </span>
        </p>
        <p className="num shrink-0 text-xs text-muted-foreground">
          {shortDate(record.from)} → {shortDate(record.to)}
        </p>
      </div>
      <p className="truncate text-xs text-muted-foreground">{record.fileName}</p>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span>
          <span className="num">{record.added}</span> ajoutée{record.added > 1 ? 's' : ''}
        </span>
        {record.duplicates > 0 && (
          <span className="text-muted-foreground">
            <span className="num">{record.duplicates}</span> déjà connue
            {record.duplicates > 1 ? 's' : ''}
          </span>
        )}
        {check && check.mismatches.length === 0 && (
          <span
            className="flex items-center gap-1 text-gain"
            title="Ce relevé indique le solde du compte : jour après jour, il suit bien la somme des montants lus."
          >
            <CircleCheck className="size-3.5" aria-hidden /> Montants cohérents avec le solde du
            relevé, sur <span className="num">{check.checkedDays}</span> jours
          </span>
        )}
        {check && check.mismatches.length > 0 && (
          <span
            className="flex items-center gap-1 text-warn"
            title="Le solde indiqué par le relevé ne suit pas la somme des montants lus : une opération a pu être mal lue."
          >
            <CircleAlert className="size-3.5" aria-hidden /> Montants et solde du relevé ne
            concordent pas le {check.mismatches.map(shortDate).join(', ')}
          </span>
        )}
        {!check && (
          <span
            className="text-muted-foreground"
            title="Les exports Trade Republic ne contiennent pas le solde du compte : ce contrôle ne peut pas être fait."
          >
            Pas de solde dans cet export, contrôle de cohérence impossible
          </span>
        )}
      </p>
    </li>
  )
}

function shortDate(date: string): string {
  const [, m, d] = date.split('-')
  return `${d}/${m}`
}
