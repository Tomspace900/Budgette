import { useQuery } from 'convex/react'
import { LoaderCircle } from 'lucide-react'
import { useEffect } from 'react'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { receiveRemoteSettings, useSettings } from '@/store/settings'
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

  useEffect(() => {
    if (transactions) useLedger.setState({ transactions })
  }, [transactions])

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
    })
    useAi.setState({ reviewedIds: ids((a) => a.aiReviewed), acceptedIds: ids((a) => a.aiAccepted) })
  }, [annotations])

  useEffect(() => {
    if (settings !== undefined) receiveRemoteSettings(settings)
  }, [settings])

  const loaded =
    transactions !== undefined && meta !== undefined && annotations !== undefined && settings !== undefined
  useEffect(() => {
    if (loaded) useLedger.setState({ loaded: true })
  }, [loaded])

  if (!loaded) {
    return (
      <main className="grid min-h-dvh place-items-center">
        <LoaderCircle className="size-5 animate-spin text-muted-foreground" aria-label="Chargement" />
      </main>
    )
  }
  return children
}
