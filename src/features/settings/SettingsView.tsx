import { useAuthActions } from '@convex-dev/auth/react'
import { LogOut } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { PasskeySection } from '@/features/auth/PasskeySection'
import { GeminiConnection } from '@/features/copilot/GeminiConnection'
import { BackupSection, ImportHistory } from '@/features/import/ImportView'
import { isDemo } from '@/lib/convex'
import { hapticsSupported } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { confirm } from '@/store/confirm'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'
import { BudgetTab } from './BudgetTab'
import { CategoriesTab } from './CategoriesTab'
import { Section } from './parts'
import { RulesTab } from './RulesTab'

const TABS = [
  { id: 'budget', label: 'Budget' },
  { id: 'categories', label: 'Catégories' },
  { id: 'rules', label: 'Règles' },
  { id: 'data', label: 'Données' },
  { id: 'account', label: 'Compte' },
] as const
type Tab = (typeof TABS)[number]['id']

export function SettingsView() {
  const [tab, setTab] = useState<Tab>('budget')
  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Réglages" className="flex gap-1 rounded-xl border bg-card p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'h-8 flex-auto rounded-lg px-2 text-[13px] whitespace-nowrap transition-colors active:scale-[0.98] sm:flex-1 sm:text-sm',
              tab === t.id ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'budget' && <BudgetTab />}
      {tab === 'categories' && <CategoriesTab />}
      {tab === 'rules' && <RulesTab />}
      {tab === 'data' && <DataTab />}
      {tab === 'account' && <AccountTab />}
    </div>
  )
}

/** Relevés importés, sauvegardes et remise à zéro. */
function DataTab() {
  const settings = useSettings()
  const manualCount = Object.keys(settings.assignments).length
  return (
    <div className="space-y-8">
      <ImportHistory />
      <BackupSection />
      <Section
        title="Données enregistrées"
        hint="Classements, catégories et règles sont conservés à part des relevés : effacer puis réimporter un relevé les retrouve intacts."
      >
        <div className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
          <span>
            Classements manuels <span className="num text-muted-foreground">· {manualCount}</span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={manualCount === 0}
            onClick={async () => {
              const confirmed = await confirm({
                title: `Effacer les ${manualCount} classements manuels ?`,
                description: 'Les règles restent en place. Les opérations reprennent la catégorie que leur donnent les règles.',
                confirmLabel: 'Effacer',
              })
              if (!confirmed) return
              settings.clearAssignments()
              useAi.getState().forgetReviewed()
            }}
          >
            Effacer
          </Button>
        </div>
        <div className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
          <span>Budget, dépenses prévues, catégories, règles et classements</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              const confirmed = await confirm({
                title: 'Tout rétablir par défaut ?',
                description: 'Le budget repart de zéro, les catégories et règles reprennent leur état d’origine et les classements manuels sont perdus.',
                confirmLabel: 'Tout rétablir',
              })
              if (!confirmed) return
              settings.reset()
              useAi.getState().forgetReviewed()
            }}
          >
            Tout rétablir par défaut
          </Button>
        </div>
      </Section>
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
