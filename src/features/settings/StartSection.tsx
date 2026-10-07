import { MoneyInput } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { formatMonth, shiftMonth } from '@/domain/budgetMonth'
import { monthsOf } from '@/domain/months'
import { todayIso } from '@/domain/pace'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { Section } from './parts'

/** Mois proposés : des premiers relevés (ou de l'an dernier) aux deux mois à venir, du plus récent au plus ancien. */
function startMonths(dataMonths: string[], current: string, chosen: string): string[] {
  const first = [dataMonths[0], shiftMonth(current, -12)].filter(Boolean).sort()[0]
  const months = new Set([chosen])
  for (let m = shiftMonth(current, 2); m >= first; m = shiftMonth(m, -1)) months.add(m)
  return [...months].sort().reverse()
}

/** Premier mois suivi avec ce budget, et matelas d'urgence gardé sur les livrets. */
export function StartSection() {
  const startMonth = useSettings((s) => s.startMonth)
  const livretFloor = useSettings((s) => s.livretFloor)
  const setStartMonth = useSettings((s) => s.setStartMonth)
  const setLivretFloor = useSettings((s) => s.setLivretFloor)
  const transactions = useLedger((s) => s.transactions)
  const months = startMonths(monthsOf(transactions), todayIso().slice(0, 7), startMonth)
  return (
    <Section title="Départ">
      <div className="flex min-h-12 items-center justify-between gap-3 px-3 py-2 text-sm">
        <span>Mois de départ</span>
        <Picker
          label="Mois de départ"
          value={startMonth}
          onChange={setStartMonth}
          options={months.map((m) => ({ value: m, label: formatMonth(m) }))}
          className="w-44"
        />
      </div>
      <div className="flex min-h-12 items-center justify-between gap-3 px-3 py-2 text-sm">
        <span>Matelas d'urgence</span>
        <MoneyInput label="Matelas d'urgence" value={livretFloor} onChange={setLivretFloor} />
      </div>
    </Section>
  )
}
