import { TriangleAlert } from 'lucide-react'
import { useMemo } from 'react'
import { Amount } from '@/components/Amount'
import { MoneyInput } from '@/components/MoneyInput'
import { knownAccounts } from '@/domain/accounts'
import { formatMonth } from '@/domain/budgetMonth'
import { todayIso } from '@/domain/pace'
import { goalOf, goalsOf, goalTarget, targetsFor } from '@/domain/settings'
import { savingsHistory } from '@/domain/trends'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { ProjectionChart } from './ProjectionChart'
import { SavingsHistoryChart } from './SavingsHistoryChart'
import { useProjection } from './useProjection'

const HORIZONS = [5, 10, 20]

export function SavingsView({ month }: { month: string }) {
  const transactions = useLedger((s) => s.transactions)
  const closingBalances = useLedger((s) => s.closingBalances)
  const settings = useSettings()
  // La projection regarde devant : elle suit le budget en vigueur aujourd'hui, pas celui du
  // dernier mois importé.
  const current = todayIso().slice(0, 7)
  const targets = targetsFor(settings, current > month ? current : month)
  const { annualRate, years, peaValue, peaOpening = 0 } = settings.projection
  const goals = goalsOf(settings)
  const savingsGoals = goals.filter((g) => g.type === 'savings')
  const investmentGoals = goals.filter((g) => g.type === 'investment')

  const { invested, projection } = useProjection()
  const monthly = investmentGoals.reduce((s, g) => s + goalTarget(g.id, targets), 0)
  const saveback = useMemo(
    () =>
      transactions
        .filter((t) => t.bankType?.includes('SAVEBACK'))
        .reduce((s, t) => s + t.amount, 0),
    [transactions],
  )

  // Solde connu des livrets, par objectif : la somme des derniers soldes de leurs comptes.
  const balances = useMemo(() => {
    const byGoal = new Map<string, number>()
    for (const a of knownAccounts(settings.accounts, transactions)) {
      const goal = goalOf(a.id, settings)
      if (a.type !== 'savings' || !goal || !closingBalances[a.id]) continue
      byGoal.set(goal.id, (byGoal.get(goal.id) ?? 0) + closingBalances[a.id].amount)
    }
    return byGoal
  }, [settings, transactions, closingBalances])
  const livretBalance = balances.size > 0 ? [...balances.values()].reduce((s, x) => s + x, 0) : null
  // Investi par objectif de placement, quand il y en a plusieurs.
  const investedByGoal = useMemo(() => {
    const byGoal = new Map<string, number>()
    for (const t of transactions) {
      const goal = goalOf(t.account, settings)
      if (goal?.type !== 'investment' || t.kind !== 'trade') continue
      byGoal.set(goal.id, (byGoal.get(goal.id) ?? 0) - t.amount - (t.fee ?? 0))
    }
    return byGoal
  }, [transactions, settings])

  const history = useMemo(
    () => savingsHistory(transactions, closingBalances, peaOpening, settings.accounts),
    [transactions, closingBalances, peaOpening, settings.accounts],
  )
  const latest = history.at(-1)
  const points = projection(monthly, years)
  const end = points.at(-1)!
  const long = projection(monthly, 20)

  return (
    <div className="space-y-4">
      {latest && (
        <Card title="Épargne aujourd'hui">
          <Amount cents={(latest.livret ?? 0) + latest.pea} className="block text-4xl font-medium sm:text-5xl" />
          {history.length >= 2 && <SavingsHistoryChart data={history} />}
        </Card>
      )}

      <Card title="Livrets">
        {livretBalance !== null ? (
          <>
            <Amount cents={livretBalance} className="block text-3xl font-medium" />
            {savingsGoals.length > 1 &&
              savingsGoals.map((g) => (
                <Row key={g.id} label={g.name}>
                  <Amount cents={balances.get(g.id) ?? 0} />
                </Row>
              ))}
            <Row label="Disponible au-dessus du matelas">
              <Amount cents={livretBalance - settings.livretFloor} className={cn(livretBalance < settings.livretFloor && 'text-warn')} />
            </Row>
            {livretBalance < settings.livretFloor && (
              <p className="flex items-start gap-2 text-xs text-warn">
                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                Le matelas d'urgence est entamé.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Aucun solde de livret connu.</p>
        )}
        <Row label="Matelas d'urgence">
          <MoneyInput label="Matelas d'urgence" value={settings.livretFloor} onChange={settings.setLivretFloor} />
        </Row>
      </Card>

      <Card
        title="Projection des placements"
        caption={`Valeur estimée en ${formatMonth(end.month).toLowerCase()}`}
      >
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <Amount cents={end.value} className="block text-3xl font-medium" />
          <dl className="grid grid-cols-2 gap-x-6 text-right">
            <div>
              <dt className="text-xs text-muted-foreground">Versé</dt>
              <dd className="mt-0.5 text-sm sm:text-base">
                <Amount cents={end.contributed} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Gains</dt>
              <dd className="mt-0.5 text-sm sm:text-base">
                <Amount cents={end.value - end.contributed} sign tone="auto" />
              </dd>
            </div>
          </dl>
        </div>

        <ProjectionChart points={points} />

        <div className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
          <label className="block text-xs text-muted-foreground">
            <span className="flex justify-between">
              Rendement annuel supposé
              <span className="num text-foreground">
                {(annualRate * 100).toLocaleString('fr-FR')} %
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={10}
              step={0.5}
              value={annualRate * 100}
              onChange={(e) => settings.setProjection({ annualRate: Number(e.target.value) / 100 })}
              className="mt-2 w-full accent-foreground"
            />
          </label>
          <div className="text-xs text-muted-foreground">
            Horizon
            <div className="mt-1.5 flex gap-1.5">
              {HORIZONS.map((h) => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={years === h}
                  onClick={() => settings.setProjection({ years: h })}
                  className={cn(
                    'num h-8 flex-1 rounded-lg border text-xs transition-colors active:scale-[0.97]',
                    years === h
                      ? 'border-foreground/20 bg-secondary text-foreground'
                      : 'hover:text-foreground',
                  )}
                >
                  {h} ans
                </button>
              ))}
            </div>
          </div>
          <div className="text-xs text-muted-foreground">
            Valeur actuelle des placements
            <span className="mt-1.5 flex items-center gap-2">
              <MoneyInput
                label="Valeur actuelle des placements"
                value={peaValue ?? invested}
                onChange={(v) => settings.setProjection({ peaValue: v })}
              />
              {peaValue !== null && (
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-foreground"
                  onClick={() => settings.setProjection({ peaValue: null })}
                >
                  Total investi
                </button>
              )}
            </span>
          </div>
        </div>

        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="py-2 text-left font-normal">Échéance</th>
              <th className="hidden py-2 text-right font-normal sm:table-cell">Versé</th>
              <th className="py-2 text-right font-normal">Gains</th>
              <th className="py-2 text-right font-normal">Valeur</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {HORIZONS.map((h) => {
              const p = long[h * 12]
              return (
                <tr key={h}>
                  <th scope="row" className="num py-2 text-left font-normal">
                    {h} ans
                  </th>
                  <td className="hidden py-2 text-right sm:table-cell">
                    <Amount cents={p.contributed} tone="muted" />
                  </td>
                  <td className="py-2 text-right">
                    <Amount cents={p.value - p.contributed} sign tone="auto" />
                  </td>
                  <td className="py-2 text-right">
                    <Amount cents={p.value} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>

      <Card title="Investi">
        {investmentGoals.length > 1 &&
          investmentGoals.map((g) => (
            <Row key={g.id} label={g.name}>
              <Amount cents={investedByGoal.get(g.id) ?? 0} />
            </Row>
          ))}
        <Row label="Investi avant le premier relevé">
          <MoneyInput
            label="Investi avant le premier relevé"
            value={peaOpening}
            onChange={(v) => settings.setProjection({ peaOpening: v })}
          />
        </Row>
        <Row label="Total investi">
          <Amount cents={invested} />
        </Row>
        {saveback !== 0 && (
          <Row label="Saveback cumulé">
            <Amount cents={saveback} />
          </Row>
        )}
      </Card>
    </div>
  )
}

function Card({
  title,
  caption,
  children,
}: {
  title: string
  caption?: string
  children: React.ReactNode
}) {
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
      <div>
        <h2 className="text-sm font-medium">{title}</h2>
        {caption && <p className="text-xs text-muted-foreground">{caption}</p>}
      </div>
      {children}
    </section>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-sm">{children}</span>
    </div>
  )
}
