import { Check, TriangleAlert } from 'lucide-react'
import { useMemo } from 'react'
import { Amount } from '@/components/Amount'
import { MoneyInput } from '@/components/MoneyInput'
import { formatMonth } from '@/domain/budgetMonth'
import { todayIso } from '@/domain/pace'
import { formatEur } from '@/domain/money'
import { targetsFor } from '@/domain/settings'
import { savingsHistory } from '@/domain/trends'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { ProjectionChart } from './ProjectionChart'
import { SavingsHistoryChart } from './SavingsHistoryChart'
import { usePeaProjection } from './usePeaProjection'

const HORIZONS = [5, 10, 20]

export function SavingsView({ month }: { month: string }) {
  const transactions = useLedger((s) => s.transactions)
  const livretBalance = useLedger((s) => s.closingBalances.livretA)
  const closingBalances = useLedger((s) => s.closingBalances)
  const settings = useSettings()
  // La projection regarde devant : elle suit le budget en vigueur aujourd'hui, pas celui du
  // dernier mois importé.
  const current = todayIso().slice(0, 7)
  const targets = targetsFor(settings, current > month ? current : month)
  const { annualRate, years, peaValue, peaOpening = 0 } = settings.projection

  const { b, invested, pending, startMonth, projection } = usePeaProjection(month)
  const dca = targets.dca
  const saveback = useMemo(
    () =>
      transactions
        .filter((t) => t.bankType?.includes('SAVEBACK'))
        .reduce((s, t) => s + t.amount, 0),
    [transactions],
  )

  const history = useMemo(
    () => savingsHistory(transactions, closingBalances, peaOpening),
    [transactions, closingBalances, peaOpening],
  )
  const latest = history.at(-1)
  const points = projection(dca, years)
  const end = points.at(-1)!
  const long = projection(dca, 20)

  const livretAfter = livretBalance
    ? livretBalance.amount - pending.reduce((s, t) => s + t.amount, 0)
    : null

  return (
    <div className="space-y-4">
      {latest && (
        <Card
          title="Épargne aujourd'hui"
          caption="Solde du Livret A et sommes versées sur le PEA, hors plus-values"
        >
          <Amount cents={(latest.livret ?? 0) + latest.pea} className="block text-4xl font-medium sm:text-5xl" />
          {history.length >= 2 && <SavingsHistoryChart data={history} />}
        </Card>
      )}

      <Card
        title="Projection du PEA"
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
            Valeur actuelle du PEA
            <span className="mt-1.5 flex items-center gap-2">
              <MoneyInput
                label="Valeur actuelle du PEA"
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
        <p className="text-xs text-muted-foreground">
          Calcul à rendement constant, capitalisé chaque mois, avec {formatEur(dca)} d'investissement mensuel
          {pending.length > 0 &&
            ` et ${pending.length} tranche${pending.length > 1 ? 's' : ''} de ${formatEur(settings.tranches.amount)}`}
          . C'est une hypothèse de travail, pas une prévision : les marchés ne progressent pas en
          ligne droite et la valeur peut baisser.
        </p>
      </Card>

      <div>
        <Card
          title="Livret A et tranches"
          caption={`Matelas d'urgence sanctuarisé : ${formatEur(settings.livretFloor)}`}
        >
          {livretBalance && livretAfter !== null ? (
            <>
              <Amount cents={livretBalance.amount} className="block text-3xl font-medium" />
              <Row label="Disponible au-dessus du matelas">
                <Amount cents={livretBalance.amount - settings.livretFloor} />
              </Row>
              <Row label="Solde après les tranches restantes">
                <Amount
                  cents={livretAfter}
                  className={livretAfter < settings.livretFloor ? 'text-warn' : ''}
                />
              </Row>
              {livretAfter < settings.livretFloor && (
                <p className="flex items-start gap-2 text-xs text-warn">
                  <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                  Il manque {formatEur(settings.livretFloor - livretAfter)} pour finir les tranches
                  sans entamer le matelas, hors provisions à venir.
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Importez un export du Livret A pour suivre son solde.
            </p>
          )}
          <ol className="divide-y border-t">
            {b.tranches.map((t) => (
              <li key={t.label} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="flex items-center gap-2">
                  <span
                    className={cn(
                      'num grid size-6 place-items-center rounded-md border text-[10px]',
                      t.done ? 'border-gain/40 text-gain' : 'text-muted-foreground',
                    )}
                  >
                    {t.done ? <Check className="size-3" aria-hidden /> : t.label}
                  </span>
                  {formatMonth(t.month)}
                </span>
                <span className="flex items-center gap-3">
                  <span className={cn('text-xs', t.done ? 'text-gain' : 'text-muted-foreground')}>
                    {t.done ? 'Faite' : t.month < startMonth ? 'En retard' : 'À venir'}
                  </span>
                  <Amount cents={t.amount} tone={t.done ? 'muted' : 'plain'} />
                </span>
              </li>
            ))}
          </ol>
          <Row label="Versé sur le PEA avant le premier relevé">
            <MoneyInput
              label="Versé sur le PEA avant le premier relevé"
              value={peaOpening}
              onChange={(v) => settings.setProjection({ peaOpening: v })}
            />
          </Row>
          <Row label="Total investi sur le PEA">
            <Amount cents={invested} />
          </Row>
          <Row label="Saveback cumulé">
            <Amount cents={saveback} />
          </Row>
        </Card>
      </div>
    </div>
  )
}

function Card({
  title,
  caption,
  children,
}: {
  title: string
  caption: string
  children: React.ReactNode
}) {
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
      <div>
        <h2 className="text-sm font-medium">{title}</h2>
        <p className="text-xs text-muted-foreground">{caption}</p>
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
