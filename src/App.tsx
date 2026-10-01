import {
  CalendarDays,
  Download,
  Eye,
  EyeOff,
  FileUp,
  LayoutDashboard,
  List,
  LogOut,
  Receipt,
  type LucideIcon,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
} from 'lucide-react'
import { useAuthActions } from '@convex-dev/auth/react'
import { useEffect, useRef, useState } from 'react'
import { type Command, CommandPalette } from '@/components/CommandPalette'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { MonthSwitcher } from '@/components/MonthSwitcher'
import { Toaster } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { formatMonth } from '@/domain/budgetMonth'
import { formatEur } from '@/domain/money'
import { monthsOf } from '@/domain/months'
import { searchTransactions } from '@/domain/search'
import { OverviewView } from '@/features/dashboard/OverviewView'
import { CopilotView } from '@/features/copilot/CopilotView'
import { ImportView } from '@/features/import/ImportView'
import { SavingsView } from '@/features/savings/SavingsView'
import { SettingsView } from '@/features/settings/SettingsView'
import { TransactionsView } from '@/features/transactions/TransactionsView'
import { exportTransactionsCsv, saveBackup } from '@/lib/dataActions'
import { haptic } from '@/lib/haptics'
import { navigation, type View } from '@/lib/useBackToClose'
import { cn } from '@/lib/utils'
import { type ImportFailure, useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { toast } from '@/store/toast'
import { useUi } from '@/store/ui'

const NAV: { view: View; label: string; icon: LucideIcon }[] = [
  { view: 'overview', label: 'Aperçu', icon: LayoutDashboard },
  { view: 'transactions', label: 'Opérations', icon: List },
  { view: 'savings', label: 'Épargne', icon: TrendingUp },
  { view: 'copilot', label: 'Copilote', icon: Sparkles },
  { view: 'settings', label: 'Réglages', icon: SlidersHorizontal },
  { view: 'import', label: 'Import', icon: FileUp },
]

export default function App() {
  const transactions = useLedger((s) => s.transactions)
  const importFiles = useLedger((s) => s.importFiles)
  const [view, setViewState] = useState<View>(() => navigation.current())
  // Les changements d'écran passent par l'historique : le geste retour du téléphone les suit.
  const setView = navigation.go
  useEffect(() => navigation.onChange(setViewState), [])
  const [selectedMonth, setSelectedMonth] = useState<string>()
  const [failures, setFailures] = useState<ImportFailure[]>([])
  const [dragging, setDragging] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [txQuery, setTxQuery] = useState('')
  const discreet = useUi((s) => s.discreet)
  const toggleDiscreet = useUi((s) => s.toggleDiscreet)
  const filePicker = useRef<HTMLInputElement>(null)
  const { signOut } = useAuthActions()

  const months = monthsOf(transactions)
  const month =
    selectedMonth && months.includes(selectedMonth) ? selectedMonth : (months[months.length - 1] ?? '')
  const empty = transactions.length === 0
  const current = empty ? 'import' : view

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return
    const result = await importFiles(files)
    setFailures(result.failures)
    haptic(result.failures.length > 0 ? 'error' : 'success')
    if (result.records.length > 0) {
      const added = result.records.reduce((n, r) => n + r.added, 0)
      const known = result.records.reduce((n, r) => n + r.duplicates, 0)
      toast(
        `${added} opération${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''}` +
          (known > 0 ? `, ${known} déjà connue${known > 1 ? 's' : ''}` : ''),
      )
    }
    setView(result.failures.length > 0 ? 'import' : 'overview')
  }

  // Dépôt de fichiers n'importe où dans la fenêtre.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragging(true)
    }
    const onLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDragging(false)
    }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragging(false)
      void handleFiles([...(e.dataTransfer?.files ?? [])])
    }
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
    }
  })

  useEffect(() => {
    document.documentElement.classList.toggle('discreet', discreet)
  }, [discreet])

  // Raccourcis globaux : ⌘K ouvre la palette, I lance un import.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [role=dialog]')) return
      if (e.key.toLowerCase() === 'i') filePicker.current?.click()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /** Dans la palette : le texte saisi sert aussi à retrouver des opérations. */
  const searchOperations = (query: string): Command[] => {
    const found = searchTransactions(transactions, useSettings.getState(), query)
    const open = (next: string) => {
      setTxQuery(next)
      setView('transactions')
    }
    return [
      {
        id: 'search-all',
        label: `Rechercher « ${query.trim()} » dans les opérations`,
        detail: `${found.length} résultat${found.length > 1 ? 's' : ''}`,
        icon: Search,
        run: () => open(query.trim()),
      },
      ...found.slice(0, 6).map((t) => ({
        id: `tx-${t.id}`,
        label: t.label,
        detail: `${t.date.slice(8, 10)}/${t.date.slice(5, 7)} · ${formatEur(t.amount)}`,
        icon: Receipt,
        // Le libellé et le montant exact suffisent à isoler l'opération dans la liste.
        run: () => open(`${t.label} ${formatEur(Math.abs(t.amount)).replace(/[^\d,]/g, '')}`),
      })),
    ]
  }

  const commands: Command[] = [
    ...NAV.filter((n) => !empty || n.view === 'import').map((n) => ({
      id: `go-${n.view}`,
      label: `Aller à ${n.label}`,
      keywords: 'ouvrir écran',
      icon: n.icon,
      run: () => setView(n.view),
    })),
    { id: 'import', label: 'Importer des relevés CSV', keywords: 'fichier bourso trade republic', shortcut: 'I', icon: FileUp, run: () => filePicker.current?.click() },
    { id: 'signout', label: 'Se déconnecter', keywords: 'compte quitter', icon: LogOut, run: () => void signOut() },
    { id: 'discreet', label: discreet ? 'Quitter le mode discret' : 'Activer le mode discret', keywords: 'flouter masquer montants', icon: discreet ? Eye : EyeOff, run: toggleDiscreet },
    ...(empty
      ? []
      : [
          { id: 'csv-month', label: `Exporter les opérations de ${formatMonth(month).toLowerCase()} en CSV`, keywords: 'tableur excel', icon: Download, run: () => exportTransactionsCsv(month) },
          { id: 'csv-all', label: 'Exporter toutes les opérations en CSV', keywords: 'tableur excel', icon: Download, run: () => exportTransactionsCsv() },
          { id: 'backup', label: 'Enregistrer une sauvegarde complète', keywords: 'json backup', icon: Save, run: saveBackup },
          ...months.toReversed().map((m) => ({
            id: `month-${m}`,
            label: `Afficher ${formatMonth(m).toLowerCase()}`,
            keywords: 'mois',
            icon: CalendarDays,
            run: () => setSelectedMonth(m),
          })),
        ]),
  ]

  return (
    <div className="min-h-dvh md:flex">
      <nav
        aria-label="Navigation principale"
        className="fixed inset-x-0 bottom-0 z-20 flex border-t bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur md:static md:w-52 md:shrink-0 md:flex-col md:gap-1 md:border-t-0 md:border-r md:p-3"
      >
        <p className="hidden px-3 pt-2 pb-5 text-sm font-semibold tracking-tight md:block">
          Budgette
        </p>
        {NAV.map(({ view: target, label, icon: Icon }) => (
          <button
            key={target}
            type="button"
            disabled={empty && target !== 'import'}
            aria-current={current === target ? 'page' : undefined}
            onClick={() => setView(target)}
            className={cn(
              'flex flex-1 flex-col items-center gap-1 py-2.5 text-[10px] text-muted-foreground transition-colors active:scale-[0.97] disabled:opacity-40 md:flex-none md:flex-row md:gap-2.5 md:rounded-lg md:px-3 md:py-2 md:text-sm',
              current === target ? 'text-foreground md:bg-secondary' : 'enabled:hover:text-foreground',
            )}
          >
            <Icon className="size-5 md:size-4" aria-hidden />
            {label}
          </button>
        ))}
      </nav>

      <div className="min-w-0 flex-1 pb-20 md:pb-0">
        <header className="sticky top-0 z-10 flex h-[calc(3.5rem+var(--safe-top))] items-center justify-between border-b bg-background/90 px-4 pt-[var(--safe-top)] backdrop-blur md:h-14 md:pt-0 md:static md:border-b-0 md:px-8 md:pt-4">
          <h1 className="text-base font-semibold tracking-tight">
            {NAV.find((n) => n.view === current)?.label}
          </h1>
          <div className="flex items-center gap-1">
            {month && current !== 'import' && (
              <MonthSwitcher months={months} month={month} onChange={setSelectedMonth} />
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-pressed={discreet}
              aria-label="Mode discret"
              title="Mode discret : flouter les montants"
              onClick={toggleDiscreet}
            >
              {discreet ? <EyeOff /> : <Eye />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Palette de commandes"
              title="Palette de commandes (⌘K)"
              onClick={() => setPaletteOpen(true)}
            >
              <Search />
            </Button>
          </div>
        </header>
        <main className="mx-auto max-w-4xl px-4 py-4 md:px-8">
          {current === 'import' && <ImportView failures={failures} onFiles={handleFiles} />}
          {current === 'overview' && month && <OverviewView month={month} />}
          {current === 'transactions' && month && (
            <TransactionsView month={month} query={txQuery} onQuery={setTxQuery} />
          )}
          {current === 'savings' && month && <SavingsView month={month} />}
          {current === 'copilot' && month && <CopilotView month={month} />}
          {current === 'settings' && month && <SettingsView month={month} />}
        </main>
      </div>

      <input
        ref={filePicker}
        type="file"
        accept=".csv,text/csv"
        multiple
        hidden
        onChange={(e) => {
          void handleFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        commands={commands}
        search={empty ? undefined : searchOperations}
      />

      <Toaster />
      <ConfirmDialog />

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-background/80 backdrop-blur-sm">
          <div className="rounded-xl border border-dashed border-ring px-10 py-8 text-sm font-medium">
            Relâchez pour importer
          </div>
        </div>
      )}
    </div>
  )
}
