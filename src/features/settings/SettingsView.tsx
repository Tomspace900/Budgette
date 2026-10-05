import { useAuthActions } from '@convex-dev/auth/react'
import { FileUp, LogOut } from 'lucide-react'
import { useState } from 'react'
import { SwipeTabs } from '@/components/SwipeTabs'
import { Button } from '@/components/ui/button'
import { PasskeySection } from '@/features/auth/PasskeySection'
import { GeminiConnection } from '@/features/copilot/GeminiConnection'
import { BackupSection, ImportHistory } from '@/features/import/ImportView'
import { isDemo } from '@/lib/convex'
import { hapticsSupported } from '@/lib/haptics'
import { navigation } from '@/lib/useBackToClose'
import { useUi } from '@/store/ui'
import { AccountsSection } from './AccountsSection'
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

/** `onImport` : ouvre le choix de fichiers, depuis Données (seul accès à l'import sur téléphone). */
export function SettingsView({ onImport }: { onImport: () => void }) {
  // L'onglet est gardé dans l'adresse : un rechargement y ramène.
  const [tab, setTabState] = useState<Tab>(
    () => TABS.find((t) => t.path !== undefined && t.path === navigation.section())?.id ?? 'budget',
  )
  const setTab = (next: Tab) => {
    setTabState(next)
    navigation.setSection(TABS.find((t) => t.id === next)?.path)
  }

  // Sur téléphone, un balayage sur le contenu change d'onglet ; au premier, il revient aux
  // onglets de l'application.
  return (
    <SwipeTabs label="Réglages" tabs={TABS} value={tab} onChange={setTab} className="space-y-6">
      {tab === 'budget' && <BudgetTab />}
      {tab === 'categories' && <CategoriesTab />}
      {tab === 'rules' && <RulesTab />}
      {tab === 'data' && <DataTab onImport={onImport} />}
      {tab === 'account' && <AccountTab />}
    </SwipeTabs>
  )
}

/** Comptes, relevés importés et sauvegardes. */
function DataTab({ onImport }: { onImport: () => void }) {
  return (
    <div className="space-y-8">
      <Button variant="secondary" size="sm" onClick={onImport}>
        <FileUp /> Importer des relevés CSV
      </Button>
      <AccountsSection />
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
      <Section title="Cet appareil">
        <label className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span>
            Retours haptiques
            {!hapticsSupported && <span className="text-muted-foreground"> · indisponibles ici</span>}
          </span>
          <input
            type="checkbox"
            disabled={!hapticsSupported}
            checked={hapticsSupported && ui.haptics}
            onChange={(e) => ui.setHaptics(e.target.checked)}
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
