import { useAuthActions } from '@convex-dev/auth/react'
import { LogOut } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { PasskeySection } from '@/features/auth/PasskeySection'
import { GeminiConnection } from '@/features/copilot/GeminiConnection'
import { BackupSection, ImportHistory } from '@/features/import/ImportView'
import { isDemo } from '@/lib/convex'
import { haptic, hapticsSupported } from '@/lib/haptics'
import { animateEnter, type Step, useSwipeTabs } from '@/lib/swipeTabs'
import { useIsDesktop } from '@/lib/useMediaQuery'
import { navigation } from '@/lib/useBackToClose'
import { cn } from '@/lib/utils'
import { useUi } from '@/store/ui'
import { BudgetTab } from './BudgetTab'
import { CategoriesTab } from './CategoriesTab'
import { Section } from './parts'
import { RulesTab } from './RulesTab'

/** `path` : la fin de l'adresse (`/reglages/regles`) ; le premier onglet n'en a pas. */
const TABS = [
  { id: 'budget', label: 'Budget', path: undefined },
  { id: 'categories', label: 'Catégories', path: 'categories' },
  { id: 'rules', label: 'Règles', path: 'regles' },
  { id: 'data', label: 'Données', path: 'donnees' },
  { id: 'account', label: 'Compte', path: 'compte' },
] as const
type Tab = (typeof TABS)[number]['id']

export function SettingsView() {
  // L'onglet est gardé dans l'adresse : un rechargement y ramène.
  const [tab, setTabState] = useState<Tab>(
    () => TABS.find((t) => t.path !== undefined && t.path === navigation.section())?.id ?? 'budget',
  )
  const setTab = (next: Tab) => {
    setTabState(next)
    navigation.setSection(TABS.find((t) => t.id === next)?.path)
  }

  // Pastille de l'onglet actif, qui glisse d'un onglet à l'autre (largeurs inégales sur téléphone).
  // `progress` (comme `--swipe`) la place entre l'onglet actif et son voisin pendant un balayage.
  const list = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLSpanElement>(null)
  const index = TABS.findIndex((t) => t.id === tab)
  const placePill = (progress = 0) => {
    const buttons = list.current?.querySelectorAll<HTMLElement>('[role="tab"]')
    const active = buttons?.[index]
    if (!active || !pill.current) return
    const neighbor = buttons?.[index + (progress > 0 ? -1 : 1)] ?? active
    const t = Math.min(Math.abs(progress), 1)
    const lerp = (a: number, b: number) => a + (b - a) * t
    pill.current.style.width = `${lerp(active.offsetWidth, neighbor.offsetWidth)}px`
    pill.current.style.transform = `translateX(${lerp(active.offsetLeft, neighbor.offsetLeft)}px)`
  }
  const placeRef = useRef(placePill)
  useLayoutEffect(() => {
    placeRef.current = placePill
  })
  useLayoutEffect(() => {
    placeRef.current()
    const observer = new ResizeObserver(() => placeRef.current())
    if (list.current) observer.observe(list.current)
    return () => observer.disconnect()
  }, [tab])

  // Balayage entre les onglets des Réglages, comme entre ceux de l'application ; au premier
  // onglet, le geste vers la droite revient aux onglets principaux.
  const isDesktop = useIsDesktop()
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useSwipeTabs({
    area: root,
    content: panel,
    root,
    nested: true,
    enabled: !isDesktop,
    canGo: (step) => TABS[index + step] !== undefined,
    go: (step) => {
      haptic('tap')
      setTab(TABS[index + step].id)
    },
    onProgress: (progress) => placeRef.current(progress),
  })

  // Le panneau qui arrive glisse depuis le côté de son onglet, au doigt comme au clic.
  const shown = useRef(index)
  useLayoutEffect(() => {
    const from = shown.current
    shown.current = index
    if (from === index || !panel.current) return
    animateEnter(panel.current, Math.sign(index - from) as Step)
  }, [index])

  return (
    <div ref={root} className="space-y-6">
      <div ref={list} role="tablist" aria-label="Réglages" className="relative flex gap-1 rounded-xl border bg-card p-1">
        <span
          ref={pill}
          aria-hidden
          className="swipe-pill pointer-events-none absolute top-1 left-0 h-8 rounded-lg bg-secondary transition-[transform,width] duration-300 ease-[cubic-bezier(0.32,1.2,0.52,1)] motion-reduce:transition-none"
        />
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'relative h-8 flex-auto rounded-lg px-2 text-[13px] whitespace-nowrap transition-colors duration-300 active:scale-[0.98] sm:flex-1 sm:text-sm',
              tab === t.id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div ref={panel}>
        {tab === 'budget' && <BudgetTab />}
        {tab === 'categories' && <CategoriesTab />}
        {tab === 'rules' && <RulesTab />}
        {tab === 'data' && <DataTab />}
        {tab === 'account' && <AccountTab />}
      </div>
    </div>
  )
}

/** Relevés importés et sauvegardes. */
function DataTab() {
  return (
    <div className="space-y-8">
      <ImportHistory />
      <BackupSection />
    </div>
  )
}

function AccountTab() {
  const ui = useUi()
  const { signOut } = useAuthActions()
  const [updating, setUpdating] = useState(false)
  // Récupère la dernière version publiée et recharge l'app dessus.
  const checkForUpdate = async () => {
    setUpdating(true)
    try {
      const registration = await navigator.serviceWorker?.getRegistration()
      await registration?.update()
    } finally {
      window.location.reload()
    }
  }
  return (
    <div className="space-y-8">
      {!isDemo && <PasskeySection />}
      {!isDemo && <GeminiConnection />}
      <Section title="Cet appareil" hint="Préférences propres à ce téléphone ou cet ordinateur, non synchronisées.">
        <label className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span>
            Retours haptiques
            <span className="block text-xs text-muted-foreground">
              {hapticsSupported
                ? 'Une vibration brève à chaque appui, plus marquée pour un import réussi ou une erreur.'
                : 'Indisponibles ici : ce navigateur ne permet pas aux sites de faire vibrer l’appareil.'}
            </span>
          </span>
          <input
            type="checkbox"
            disabled={!hapticsSupported}
            checked={hapticsSupported && ui.haptics}
            onChange={(e) => ui.setHaptics(e.target.checked)}
            className="size-4 accent-foreground"
          />
        </label>
        <label className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span>
            Mode discret
            <span className="block text-xs text-muted-foreground">Floute tous les montants à l'écran.</span>
          </span>
          <input
            type="checkbox"
            checked={ui.discreet}
            onChange={ui.toggleDiscreet}
            className="size-4 accent-foreground"
          />
        </label>
        <div className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span>
            Version
            <span className="num block text-xs text-muted-foreground">
              {__BUILD__.commit} · {new Date(__BUILD__.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
            </span>
          </span>
          <Button variant="ghost" size="sm" disabled={updating} onClick={checkForUpdate}>
            {updating ? 'Vérification…' : 'Mettre à jour'}
          </Button>
        </div>
      </Section>
      <Button variant="secondary" onClick={() => void signOut()}>
        <LogOut /> Se déconnecter
      </Button>
    </div>
  )
}
