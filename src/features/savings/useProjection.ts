import { useMemo } from 'react'
import { accountType } from '@/domain/accounts'
import { shiftMonth } from '@/domain/budgetMonth'
import { todayIso } from '@/domain/pace'
import { project } from '@/domain/projection'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'

/**
 * Projection des placements à partir du mois prochain : valeur actuelle (saisie, ou à défaut le
 * total investi, sommes antérieures aux relevés comprises) et versement mensuel. Partagée par
 * l'écran Épargne et la simulation du budget.
 */
export function useProjection() {
  const transactions = useLedger((s) => s.transactions)
  const accounts = useSettings((s) => s.accounts)
  const { annualRate, peaValue, peaOpening = 0 } = useSettings((s) => s.projection)

  const invested = useMemo(
    () =>
      transactions
        .filter((t) => accountType(t, accounts) === 'investment' && t.kind === 'trade')
        .reduce((s, t) => s - t.amount - (t.fee ?? 0), peaOpening),
    [transactions, peaOpening, accounts],
  )
  const startMonth = shiftMonth(todayIso().slice(0, 7), 1)

  const projection = (monthly: number, years: number) =>
    project({ startMonth, startValue: peaValue ?? invested, monthlyContribution: monthly, lumpSums: [], annualRate, years })

  return { invested, projection }
}
