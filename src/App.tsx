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
  TrendingUp,
} from 'lucide-react'
import { useAuthActions } from '@convex-dev/auth/react'
import { useQuery } from 'convex/react'
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type Command, CommandPalette } from '@/components/CommandPalette'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { MonthSwitcher } from '@/components/MonthSwitcher'
import { Toaster } from '@/components/Toaster'
import { TransactionSheet } from '@/components/TransactionSheet'
import { AppLogo } from '@/components/AppLogo'
import { Button } from '@/components/ui/button'
import { formatMonth, shiftMonth } from '@/domain/budgetMonth'
import { formatEur } from '@/domain/money'
import { monthsOf } from '@/domain/months'
import { searchTransactions } from '@/domain/search'
import { OverviewView } from '@/features/dashboard/OverviewView'
import { CopilotButton } from '@/features/copilot/CopilotButton'
import { CopilotPanel } from '@/features/copilot/CopilotPanel'
import { ImportView } from '@/features/import/ImportView'
import { SavingsView } from '@/features/savings/SavingsView'
import { SettingsView } from '@/features/settings/SettingsView'
import { TransactionsView } from '@/features/transactions/TransactionsView'
import { isDemo } from '@/lib/convex'
import { exportTransactionsCsv, saveBackup } from '@/lib/dataActions'
import { haptic } from '@/lib/haptics'
import { animateEnter, type Step, useSwipeTabs } from '@/lib/swipeTabs'
import { navigation, type View } from '@/lib/useBackToClose'
import { useIsDesktop } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'
import { closeCopilot, openCopilot } from '@/store/copilot'
import { type ImportFailure, useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { toast } from '@/store/toast'
import { useUi } from '@/store/ui'
import { api } from '../convex/_generated/api'

/**
 * Écrans de l'application. L'import se fait depuis un ordinateur : sur téléphone, il n'a pas
 * d'onglet, et l'historique des imports se retrouve dans Réglages → Données.
 */
const NAV: { view: View; label: string; icon: LucideIcon; desktopOnly?: boolean }[] = [
  { view: 'overview', label: 'Aperçu', icon: LayoutDashboard },
  { view: 'transactions', label: 'Opérations', icon: List },
  { view: 'savings', label: 'Épargne', icon: TrendingUp },
  { view: 'import', label: 'Import', icon: FileUp, desktopOnly: true },
  { view: 'settings', label: 'Réglages', icon: SlidersHorizontal },
]

/** Le sélecteur de mois n'a de sens que sur ces écrans ; les autres ne dépendent pas du mois affiché. */
const MONTHLY: View[] = ['overview', 'transactions']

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
  const [toClassify, setToClassify] = useState(false)
  const [autoClassify, setAutoClassify] = useState<{ id: number; months: string[] } | null>(null)
  const discreet = useUi((s) => s.discreet)
  const toggleDiscreet = useUi((s) => s.toggleDiscreet)
  const filePicker = useRef<HTMLInputElement>(null)
  const { signOut } = useAuthActions()
  const isDesktop = useIsDesktop()
  const nav = NAV.filter((n) => isDesktop || !n.desktopOnly)
  const aiStatus = useQuery(api.ai.status, isDemo ? 'skip' : {})
  const conversation = useQuery(api.chat.list, aiStatus?.configured ? {} : 'skip')
  const geminiAvailable = aiStatus?.configured === true

  const months = monthsOf(transactions)
  const month =
    selectedMonth && months.includes(selectedMonth) ? selectedMonth : (months[months.length - 1] ?? '')
  const empty = transactions.length === 0
  // Un écran gardé dans l'historique peut ne plus exister sur cet appareil (Import sur téléphone).
  const current: View = empty ? 'import' : nav.some((n) => n.view === view) ? view : 'overview'
  // Sans aucune opération sur téléphone : rien à consulter, l'import se fait depuis un ordinateur.
  const welcome = empty && !isDesktop
  const latestMonth = months.at(-1) ?? ''

  // Onglets atteignables d'un balayage, dans l'ordre de la barre.
  const tabs = empty ? [] : nav.map((n) => n.view)
  const tabIndex = tabs.indexOf(current)
  const navIndex = nav.findIndex((n) => n.view === current)
  const rootRef = useRef<HTMLDivElement>(null)
  const columnRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  useSwipeTabs({
    area: columnRef,
    content: mainRef,
    root: rootRef,
    enabled: !isDesktop && tabs.length > 1,
    canGo: (step) => tabIndex >= 0 && tabs[tabIndex + step] !== undefined,
    go: (step) => {
      haptic('tap')
      setView(tabs[tabIndex + step])
    },
  })

  // L'écran qui arrive glisse depuis le côté de son onglet.
  const shown = useRef(current)
  useLayoutEffect(() => {
    const from = NAV.findIndex((n) => n.view === shown.current)
    const to = NAV.findIndex((n) => n.view === current)
    shown.current = current
    if (from === to || !mainRef.current) return
    animateEnter(mainRef.current, Math.sign(to - from) as Step)
  }, [current])

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return
    const result = await importFiles(files)
    setFailures(result.failures)
    haptic(result.failures.length > 0 ? 'error' : 'success')
    // Sur téléphone, pas d'écran Import pour détailler les échecs : un toast par fichier refusé.
    if (!isDesktop) {
      for (const f of result.failures) toast(`${f.fileName} : ${f.error}`, { tone: 'error' })
    }
    if (result.records.length > 0) {
      const added = result.records.reduce((n, r) => n + r.added, 0)
      const known = result.records.reduce((n, r) => n + r.duplicates, 0)
      // Les nouvelles opérations se classent dans la foulée : Gemini analyse les mois importés.
      const dated = result.records.filter((r) => /^\d{4}-\d{2}/.test(r.from) && /^\d{4}-\d{2}/.test(r.to))
      const first = dated.map((r) => r.from.slice(0, 7)).sort()[0]
      const last = dated.map((r) => r.to.slice(0, 7)).sort().at(-1)
      const classifyImported = () => {
        const covered: string[] = []
        for (let m = first!; m <= last!; m = shiftMonth(m, 1)) covered.push(m)
        setSelectedMonth(last)
        setTxQuery('')
        setToClassify(true)
        setAutoClassify({ id: Date.now(), months: covered })
        setView('transactions')
      }
      toast(
        `${added} opération${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''}` +
          (known > 0 ? `, ${known} déjà connue${known > 1 ? 's' : ''}` : ''),
        added > 0 && geminiAvailable && first && last ? { action: { label: 'Classer avec Gemini', run: classifyImported } } : {},
      )
    }
    if (result.failures.length === 0) setView('overview')
    else if (isDesktop) setView('import')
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

  // Un nouvel écran s'ouvre en haut, pas à la hauteur où l'on avait laissé le précédent.
  // Accolades obligatoires : les navigateurs récents font renvoyer une promesse à scrollTo,
  // et React appellerait ce retour comme fonction de nettoyage de l'effet.
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [current])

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
    // Rien trouvé : pas d'entrée « 0 résultat », la question peut aller au copilote.
    if (found.length === 0) return []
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
    ...nav.filter((n) => !empty || n.view === 'import').map((n) => ({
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
    <div ref={rootRef} className="min-h-dvh md:flex">
      <nav
        aria-label="Navigation principale"
        hidden={welcome}
        className="fixed inset-x-0 bottom-0 z-20 flex border-t bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur md:static md:w-52 md:shrink-0 md:flex-col md:gap-1 md:border-t-0 md:border-r md:p-3"
      >
        <p className="hidden items-center gap-2.5 px-3 pt-2 pb-5 text-sm font-semibold tracking-tight md:flex">
          <AppLogo className="size-6" />
          Budgette
        </p>
        <div
          className="relative flex flex-1 md:flex-none md:flex-col md:gap-1"
          style={{ '--tab': navIndex, '--tabs': nav.length } as CSSProperties}
        >
          {/* L'onglet actif est marqué par une pastille qui glisse de l'un à l'autre, et suit le
              doigt pendant un balayage. */}
          {navIndex >= 0 && (
            <span aria-hidden className="tab-indicator pointer-events-none absolute top-0 left-0">
              <span className="mx-auto mt-2 block h-7 w-12 rounded-full bg-secondary md:m-0 md:size-full md:rounded-lg" />
            </span>
          )}
          {nav.map(({ view: target, label, icon: Icon }) => (
            <button
              key={target}
              type="button"
              disabled={empty && target !== 'import'}
              aria-current={current === target ? 'page' : undefined}
              onClick={() => setView(target)}
              className={cn(
                'relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground transition-colors duration-300 active:scale-[0.97] disabled:opacity-40 md:h-9 md:flex-none md:flex-row md:gap-2.5 md:rounded-lg md:px-3 md:py-0 md:text-sm',
                current === target ? 'text-foreground' : 'enabled:hover:text-foreground',
              )}
            >
              <span className="grid h-7 w-12 place-items-center md:contents">
                <Icon
                  className={cn(
                    'size-5 transition-transform duration-300 md:size-4',
                    current === target && 'max-md:scale-110',
                  )}
                  aria-hidden
                />
              </span>
              {label}
            </button>
          ))}
        </div>
      </nav>

      {/* Sur téléphone, un balayage horizontal n'importe où dans l'écran change d'onglet. */}
      <div
        ref={columnRef}
        className="min-h-dvh min-w-0 flex-1 touch-pan-y touch-pinch-zoom overflow-x-clip pb-20 md:min-h-0 md:pb-0"
      >
        <header className="sticky top-0 z-10 flex h-[calc(3.5rem+var(--safe-top))] items-center justify-between border-b bg-background/90 px-4 pt-[var(--safe-top)] backdrop-blur md:h-14 md:pt-0 md:static md:border-b-0 md:px-8 md:pt-4">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* Sur ordinateur, le logo est déjà en tête de la barre latérale. */}
            <AppLogo className="md:hidden" />
            {/* Sur téléphone, le sélecteur de mois ne laisse de place qu'au logo ; l'onglet actif
                reste signalé par la barre du bas. */}
            <h1
              key={welcome ? 'welcome' : current}
              className={cn(
                'truncate text-base font-semibold tracking-tight animate-in duration-300 fade-in motion-safe:slide-in-from-bottom-1',
                month && MONTHLY.includes(current) && 'max-md:sr-only',
              )}
            >
              {welcome ? 'Budgette' : nav.find((n) => n.view === current)?.label}
            </h1>
          </div>
          <div className="flex items-center gap-1">
            {month && MONTHLY.includes(current) && (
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
            {geminiAvailable && month && <CopilotButton />}
            <Button
              variant="ghost"
              size="icon"
              aria-label="Rechercher ou demander"
              title="Rechercher ou demander à Budgette (⌘K)"
              onClick={() => setPaletteOpen(true)}
            >
              <Search />
            </Button>
          </div>
        </header>
        <main ref={mainRef} className="mx-auto max-w-4xl px-4 py-4 md:px-8">
          {/* Une erreur dans un écran reste dans cet écran ; changer d'onglet repart de zéro. */}
          <ErrorBoundary key={current} onReset={() => setView('overview')} resetLabel="Revenir à l'Aperçu">
          {welcome && <MobileWelcome onPick={() => filePicker.current?.click()} />}
          {current === 'import' && !welcome && <ImportView failures={failures} onFiles={handleFiles} />}
          {current === 'overview' && month && (
            <OverviewView
              month={month}
              months={months}
              onSelectMonth={setSelectedMonth}
              onImport={isDesktop ? () => filePicker.current?.click() : undefined}
              onReview={() => {
                setTxQuery('')
                setToClassify(true)
                setView('transactions')
              }}
            />
          )}
          {current === 'transactions' && month && (
            <TransactionsView
              month={month}
              query={txQuery}
              onQuery={setTxQuery}
              geminiAvailable={geminiAvailable}
              toClassify={toClassify}
              onToClassify={setToClassify}
              autoClassify={autoClassify}
            />
          )}
          {current === 'savings' && latestMonth && <SavingsView month={latestMonth} />}
          {current === 'settings' && !empty && <SettingsView />}
          </ErrorBoundary>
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
      {geminiAvailable && month && <CopilotPanel month={month} />}

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        commands={commands}
        search={empty ? undefined : searchOperations}
        chat={
          month
            ? {
                available: geminiAvailable,
                hasConversation: (conversation?.length ?? 0) > 0,
                ask: (text) => openCopilot(text ?? undefined),
              }
            : undefined
        }
      />

      <TransactionSheet
        onSearch={(query) => {
          // Sur téléphone, le volet du copilote couvrirait la liste demandée.
          if (!isDesktop) closeCopilot()
          setTxQuery(query)
          setView('transactions')
        }}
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

/** Premier lancement sur téléphone : les relevés s'importent depuis un ordinateur. */
function MobileWelcome({ onPick }: { onPick: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-2 py-16 text-center">
      <FileUp className="size-6 text-muted-foreground" aria-hidden />
      <h2 className="text-base font-medium">Aucun relevé pour l'instant</h2>
      <p className="max-w-xs text-sm text-muted-foreground">
        Ouvrez Budgette sur un ordinateur et déposez-y vos exports CSV BoursoBank et Trade Republic.
        Ils apparaîtront ici aussitôt.
      </p>
      <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onPick}>
        Importer depuis ce téléphone
      </Button>
    </div>
  )
}
