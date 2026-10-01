import { Amount } from '@/components/Amount'
import { Panel } from '@/components/Panel'
import { TransactionRow } from '@/components/TransactionRow'
import type { Transaction } from '@/domain/types'

export interface Drill {
  title: string
  transactions: Transaction[]
}

/** Volet listant les opérations derrière une ligne du budget. */
export function DrillSheet({
  drill,
  open,
  onClose,
}: {
  /** Conservé après fermeture pour que le contenu reste affiché pendant l'animation. */
  drill: Drill | null
  open: boolean
  onClose: () => void
}) {
  const list = [...(drill?.transactions ?? [])].sort(
    (a, b) => b.date.localeCompare(a.date) || a.amount - b.amount,
  )
  const total = list.reduce((s, t) => s + t.amount, 0)
  return (
    <Panel
      open={open}
      onClose={onClose}
      title={drill?.title}
      description={
        <>
          <span className="num">{list.length}</span> opération{list.length > 1 ? 's' : ''} ·{' '}
          <Amount cents={total} sign className="text-foreground" />
        </>
      }
    >
      {list.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Aucune opération ce mois-ci.</p>
      ) : (
        <ul className="divide-y">
          {list.map((t) => (
            <TransactionRow key={t.id} t={t} showDate />
          ))}
        </ul>
      )}
    </Panel>
  )
}
