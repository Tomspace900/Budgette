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
import { toast } from '@/store/toast'
import { useUi } from '@/store/ui'
import { checkForUpdate, restart, useUpdate } from '@/store/update'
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
  const [checking, setChecking] = useState(false)
  const waiting = useUpdate((u) => u.waiting)
  // Une version qui attend s'applique ; sinon on cherche, et la fenêtre de mise à jour s'ouvre si besoin.
  const update = async () => {
    if (waiting) return restart()
    setChecking(true)
    try {
      if (!(await checkForUpdate())) toast(`Budgette ${__BUILD__.version} est à jour`)
    } catch {
      toast('Impossible de vérifier les mises à jour', { tone: 'error' })
    } finally {
      setChecking(false)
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
        <div className="space-y-2 px-3 py-2 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span>
              Budgette <span className="num">{__BUILD__.version}</span>
              <span className="num block text-xs text-muted-foreground">
                {new Date(__BUILD__.date).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })} ·{' '}
                {__BUILD__.commit}
              </span>
            </span>
            <Button variant={waiting ? 'default' : 'ghost'} size="sm" disabled={checking} onClick={() => void update()}>
              {waiting ? 'Redémarrer' : checking ? 'Vérification…' : 'Rechercher une mise à jour'}
            </Button>
          </div>
          {__BUILD__.notes.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              {__BUILD__.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      </Section>
      <Button variant="secondary" onClick={() => void signOut()}>
        <LogOut /> Se déconnecter
      </Button>
    </div>
  )
}
