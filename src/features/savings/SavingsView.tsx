import { Check, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { MoneyInput } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { computeMonth } from '@/domain/budget'
import { formatMonth, shiftMonth } from '@/domain/budgetMonth'
import { formatEur } from '@/domain/money'
import { todayIso } from '@/domain/pace'
import { project } from '@/domain/projection'
import { cushionTarget, targetsFor } from '@/domain/settings'
import { savingsHistory } from '@/domain/trends'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { ProjectionChart } from './ProjectionChart'
import { SavingsHistoryChart } from './SavingsHistoryChart'

const HORIZONS = [5, 10, 20]

interface Simulation {
  envelope?: number
  dca?: number
  provision?: number
  /** Charge fixe hypothétique en plus des dépenses prévues. */
  extra: number
}

export function SavingsView({ month }: { month: string }) {
  const transactions = useLedger((s) => s.transactions)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const livretBalance = useLedger((s) => s.closingBalances.livretA)
  const closingBalances = useLedger((s) => s.closingBalances)
  const settings = useSettings()
  const targets = targetsFor(settings, month)
  const { annualRate, years, peaValue } = settings.projection

  // Simulation « et si » : écarts par rapport aux cibles du mois affiché.
  const [sim, setSim] = useState<Simulation>({ extra: 0 })
  const envelope = sim.envelope ?? targets.envelope
  const dca = sim.dca ?? targets.dca
  const provision = sim.provision ?? targets.livretProvision
  const simulating =
    envelope !== targets.envelope ||
    dca !== targets.dca ||
    provision !== targets.livretProvision ||
    sim.extra !== 0

  const b = useMemo(
    () => computeMonth(transactions, month, settings, new Set(exceptionalIds)),
    [transactions, month, settings, exceptionalIds],
  )
  const invested = useMemo(
    () =>
      transactions
        .filter((t) => t.account === 'pea' && t.kind === 'trade')
        .reduce((s, t) => s - t.amount - (t.fee ?? 0), 0),
    [transactions],
  )
  const saveback = useMemo(
    () =>
      transactions
        .filter((t) => t.bankType?.includes('SAVEBACK'))
        .reduce((s, t) => s + t.amount, 0),
    [transactions],
  )

  const history = useMemo(() => savingsHistory(transactions, closingBalances), [transactions, closingBalances])
  const latest = history.at(-1)
  const startMonth = shiftMonth(todayIso().slice(0, 7), 1)
  const pending = b.tranches.filter((t) => !t.done)
  const projection = (monthly: number, horizon: number) =>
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
      years: horizon,
    })
  const points = projection(dca, years)
  const end = points.at(-1)!
  const planEnd = projection(targets.dca, years).at(-1)!
  const long = projection(dca, 20)

  const cushionNow = cushionTarget(settings, targets)
  const cushionSim =
    cushionTarget(settings, { ...targets, envelope, dca, livretProvision: provision }) - sim.extra

  const livretAfter = livretBalance
    ? livretBalance.amount - pending.reduce((s, t) => s + t.amount, 0)
    : null

  return (
    <div className="space-y-4">
      {latest && (
        <Card
          title="Épargne aujourd'hui"
          caption="D'après les relevés : solde du Livret A et sommes versées sur le PEA, hors plus-values"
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

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Et si…"
          caption="Ajustez les montants ; rien n'est enregistré tant que vous n'appliquez pas"
        >
          <SimRow
            label="Courses et sorties"
            value={envelope}
            base={targets.envelope}
            onChange={(v) => setSim((s) => ({ ...s, envelope: v }))}
          />
          <SimRow
            label="Investissement (PEA)"
            value={dca}
            base={targets.dca}
            onChange={(v) => setSim((s) => ({ ...s, dca: v }))}
          />
          <SimRow
            label="Épargne Livret A"
            value={provision}
            base={targets.livretProvision}
            onChange={(v) => setSim((s) => ({ ...s, provision: v }))}
          />
          <SimRow
            label="Nouvelle charge fixe"
            value={sim.extra}
            base={0}
            onChange={(v) => setSim((s) => ({ ...s, extra: v }))}
          />

          <div className="space-y-1.5 border-t pt-3">
            <Result label="Marge mensuelle" value={cushionSim} delta={cushionSim - cushionNow} negativeIsBad />
            <Result
              label="Marge sur un an"
              value={cushionSim * 12}
              delta={(cushionSim - cushionNow) * 12}
              negativeIsBad
            />
            <Result label={`PEA dans ${years} ans`} value={end.value} delta={end.value - planEnd.value} />
          </div>
          {cushionSim < 0 && (
            <p className="flex items-start gap-2 text-xs text-loss">
              <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
              Ce scénario dépense plus que le salaire : il manque {formatEur(-cushionSim)} par mois.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!simulating || sim.extra !== 0}
              onClick={() => {
                settings.setTargets(month, (t) => ({ ...t, envelope, dca, livretProvision: provision }))
                setSim({ extra: 0 })
              }}
            >
              Appliquer à partir de {formatMonth(month).toLowerCase()}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              disabled={!simulating}
              onClick={() => setSim({ extra: 0 })}
            >
              Réinitialiser
            </Button>
          </div>
          {sim.extra !== 0 && (
            <p className="text-xs text-muted-foreground">
              Une nouvelle charge fixe se crée comme dépense prévue dans Réglages ; remettez-la à zéro
              ici pour appliquer le reste.
            </p>
          )}
        </Card>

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
          <Row label="Total investi sur le PEA d'après les relevés">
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

function SimRow({
  label,
  value,
  base,
  onChange,
}: {
  label: string
  value: number
  base: number
  onChange: (cents: number) => void
}) {
  const max = Math.max(base * 2, 60_000)
  return (
    <div className="text-xs text-muted-foreground">
      <div className="flex items-center justify-between gap-3">
        <span>
          {label}
          {value !== base && <Amount cents={value - base} sign className="ml-2 text-foreground" />}
        </span>
        <MoneyInput value={value} onChange={onChange} label={label} />
      </div>
      <input
        type="range"
        min={0}
        max={max}
        step={1000}
        value={Math.min(value, max)}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={`${label}, curseur`}
        className="mt-1.5 w-full accent-foreground"
      />
    </div>
  )
}

function Result({
  label,
  value,
  delta,
  negativeIsBad,
}: {
  label: string
  value: number
  delta: number
  negativeIsBad?: boolean
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span>
        {delta !== 0 && (
          <Amount cents={delta} sign className={cn('mr-2', delta > 0 ? 'text-gain' : 'text-loss')} />
        )}
        <Amount cents={value} className={cn('text-sm', negativeIsBad && value < 0 && 'text-loss')} />
      </span>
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
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-sm">{children}</span>
    </div>
  )
}
