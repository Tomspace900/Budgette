import { useQuery } from 'convex/react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Loading } from './AuthGate'
import { useLedger } from '@/store/ledger'
import { ensureAccountRules, receiveRemoteSettings, useSettings } from '@/store/settings'
import { api } from '../../../convex/_generated/api'

/**
 * Synchronise uniquement les réglages (`api.settings.get`) et les métadonnées légères
 * (`api.ledger.meta` : imports, soldes, résumés mensuels, bornes par compte). Les opérations
 * elles-mêmes sont chargées à la demande par écran via `src/data/ledger.ts`.
 */
export function ConvexSync({ children }: { children: React.ReactNode }) {
  const meta = useQuery(api.ledger.meta)
  const settings = useQuery(api.settings.get)

  useEffect(() => {
    if (!meta) return
    useLedger.setState({
      imports: meta.imports,
      closingBalances: Object.fromEntries(
        meta.balances.map(({ account, amount, asOf }) => [account, { amount, asOf }]),
      ),
      monthSummaries: meta.monthSummaries,
      accountStats: Object.fromEntries(
        meta.accountStats.map(({ account, minDate, maxDate }) => [account, { minDate, maxDate }]),
      ),
    })
  }, [meta])

  useEffect(() => {
    if (settings !== undefined) receiveRemoteSettings(settings)
  }, [settings])

  const loaded = meta !== undefined && settings !== undefined
  useEffect(() => {
    if (loaded) useLedger.setState({ loaded: true })
  }, [loaded])

  // Après les réglages du serveur, jamais avant : sinon les réglages par défaut seraient enregistrés.
  const accounts = useSettings((s) => s.accounts)
  useEffect(() => {
    if (loaded) ensureAccountRules()
  }, [loaded, accounts])

  if (!loaded) {
    // Hors ligne, rien n'arrivera : on le dit plutôt que d'afficher un écran qui attend.
    if (!navigator.onLine) {
      return (
        <main className="grid min-h-dvh place-items-center px-6 text-center">
          <div className="flex flex-col items-center">
            <Loading />
          </div>
        </main>
      )
    }
    return <Skeleton />
  }
  return children
}

/** Silhouette de l'Aperçu pendant le premier chargement : la page ne saute pas à l'arrivée des données. */
function Skeleton() {
  const block = 'animate-pulse rounded-xl bg-secondary'
  // Un chargement qui n'aboutit pas ne doit pas laisser une silhouette indéfiniment.
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 12_000)
    return () => clearTimeout(timer)
  }, [])
  if (slow) {
    return (
      <main className="grid min-h-dvh place-items-center px-6 text-center">
        <div className="flex max-w-xs flex-col items-center gap-3">
          <p className="text-sm text-muted-foreground">Le chargement de vos données n'aboutit pas.</p>
          <Button variant="secondary" onClick={() => window.location.reload()}>
            Recharger
          </Button>
        </div>
      </main>
    )
  }
  return (
    <div className="min-h-dvh md:flex" aria-busy="true" aria-label="Chargement">
      <div className="hidden w-52 shrink-0 border-r md:block" />
      <div className="min-w-0 flex-1">
        <div className="flex h-[calc(3.5rem+var(--safe-top))] items-center border-b px-4 pt-(--safe-top) md:h-14 md:border-b-0 md:px-8 md:pt-4">
          <div className="h-4 w-20 animate-pulse rounded bg-secondary" />
        </div>
        <div className="mx-auto max-w-4xl space-y-4 px-4 py-4 md:px-8">
          <div className={`${block} h-72`} />
          <div className="grid gap-4 lg:grid-cols-2">
            <div className={`${block} h-48`} />
            <div className={`${block} h-48`} />
          </div>
          <div className={`${block} h-64`} />
        </div>
      </div>
    </div>
  )
}
