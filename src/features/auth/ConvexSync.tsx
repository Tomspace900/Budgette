import { useQuery } from 'convex/react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { withSalaries } from '@/domain/salary'
import { useAi } from '@/store/ai'
import { Loading } from './AuthGate'
import { useLedger } from '@/store/ledger'
import { ensureAccountRules, receiveRemoteSettings, useSettings } from '@/store/settings'
import type { FunctionReturnType } from 'convex/server'
import { api } from '../../../convex/_generated/api'

type Annotation = FunctionReturnType<typeof api.annotations.list>[number]

/**
 * Recopie dans les stores ce que Convex envoie, en temps réel. Les écrans lisent les stores
 * comme avant ; une modification faite sur un autre appareil apparaît ici sans recharger.
 */
export function ConvexSync({ children }: { children: React.ReactNode }) {
  const transactions = useQuery(api.ledger.transactions)
  const meta = useQuery(api.ledger.meta)
  const annotations = useQuery(api.annotations.list)
  const settings = useQuery(api.settings.get)

  // Le mois d'un salaire suit sa catégorie : à recalculer dès qu'un classement change.
  const assignments = useSettings((s) => s.assignments)
  const rules = useSettings((s) => s.rules)
  const categories = useSettings((s) => s.categories)
  useEffect(() => {
    if (transactions) useLedger.setState({ transactions: withSalaries(transactions, useSettings.getState()) })
  }, [transactions, assignments, rules, categories])

  useEffect(() => {
    if (!meta) return
    useLedger.setState({
      imports: meta.imports,
      closingBalances: Object.fromEntries(
        meta.balances.map(({ account, amount, asOf }) => [account, { amount, asOf }]),
      ),
    })
  }, [meta])

  useEffect(() => {
    if (!annotations) return
    const ids = (keep: (a: Annotation) => unknown) =>
      annotations.filter(keep).map((a) => a.txId)
    useLedger.setState({ exceptionalIds: ids((a) => a.exceptional) })
    useSettings.setState({
      assignments: Object.fromEntries(
        annotations.flatMap((a) => (a.assignment ? [[a.txId, a.assignment]] : [])),
      ),
      plannedLinks: Object.fromEntries(
        annotations.flatMap((a) => (a.planned !== undefined ? [[a.txId, a.planned]] : [])),
      ),
      smoothing: Object.fromEntries(
        annotations.flatMap((a) => (a.smoothMonths !== undefined ? [[a.txId, a.smoothMonths]] : [])),
      ),
    })
    useAi.setState({ acceptedIds: ids((a) => a.aiAccepted) })
  }, [annotations])

  useEffect(() => {
    if (settings !== undefined) receiveRemoteSettings(settings)
  }, [settings])

  const loaded =
    transactions !== undefined && meta !== undefined && annotations !== undefined && settings !== undefined
  useEffect(() => {
    if (loaded) useLedger.setState({ loaded: true })
  }, [loaded])

  // Après les réglages du serveur, jamais avant : sinon les réglages par défaut seraient enregistrés.
  const accounts = useSettings((s) => s.accounts)
  useEffect(() => {
    if (loaded && transactions) ensureAccountRules(transactions)
  }, [loaded, transactions, accounts])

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
