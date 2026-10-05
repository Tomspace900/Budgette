import { useMemo } from 'react'
import { accountType } from '@/domain/accounts'
import { computeMonth } from '@/domain/budget'
import { shiftMonth } from '@/domain/budgetMonth'
import { todayIso } from '@/domain/pace'
import { project } from '@/domain/projection'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'

/**
 * Projection du PEA à partir du mois prochain : valeur actuelle (saisie, ou à défaut le total
 * investi, versements antérieurs aux relevés compris), versement mensuel, tranches restantes du
 * Livret A. Partagée par l'écran Épargne et la simulation du budget.
 */
export function usePeaProjection(month: string) {
  const transactions = useLedger((s) => s.transactions)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const settings = useSettings()
  const { annualRate, peaValue, peaOpening = 0 } = settings.projection

  const b = useMemo(
    () => computeMonth(transactions, month, settings, new Set(exceptionalIds)),
    [transactions, month, settings, exceptionalIds],
  )
  const invested = useMemo(
    () =>
      transactions
        .filter((t) => accountType(t, settings.accounts) === 'investment' && t.kind === 'trade')
        .reduce((s, t) => s - t.amount - (t.fee ?? 0), peaOpening),
    [transactions, peaOpening, settings.accounts],
  )
  const startMonth = shiftMonth(todayIso().slice(0, 7), 1)
  const pending = b.tranches.filter((t) => !t.done)

  const projection = (monthly: number, years: number) =>
    project({
      startMonth,
      startValue: peaValue ?? invested,
      monthlyContribution: monthly,
      // Une tranche en retard est versée dès le premier mois projeté.
      lumpSums: pending.map((t) => ({
        month: t.month < startMonth ? startMonth : t.month,
        amount: t.amount,
      })),
      annualRate,
      years,
    })

  return { b, invested, pending, startMonth, projection }
}
