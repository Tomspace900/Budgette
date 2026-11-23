const wholeEur = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
})

function fmt(cents: number, sign = false): string {
  const rounded = Math.round(cents / 100)
  const text = wholeEur.format(rounded)
  return sign && rounded > 0 ? `+${text}` : text
}

interface Step {
  key: string
  label: string
  from: number
  to: number
  value: number
  sign?: boolean
  color: string
  opacity?: number
  labelColor?: string
  valueColor?: string
  bold?: boolean
  onClick?: () => void
}

/** Mini-cascade SVG : Revenus → −Dépenses → (−Exc.) → Épargne réelle (ou Déficit). */
export function SavingsWaterfall({
  income,
  regularSpent,
  excSpent,
  net,
  onClickIncome,
  onClickSpent,
  onClickExceptional,
}: {
  income: number
  regularSpent: number
  excSpent: number
  net: number
  onClickIncome?: () => void
  onClickSpent?: () => void
  onClickExceptional?: () => void
}) {
  const afterRegular = income - regularSpent
  const steps: Step[] = [
    {
      key: 'income',
      label: 'Revenus',
      from: 0,
      to: income,
      value: income,
      color: 'var(--gain)',
      opacity: 0.72,
      valueColor: 'var(--gain)',
      onClick: onClickIncome,
    },
    {
      key: 'spent',
      label: 'Dépenses',
      from: income,
      to: afterRegular,
      value: -regularSpent,
      sign: true,
      color: 'var(--cat-orange)',
      opacity: 0.78,
      valueColor: 'var(--muted-foreground)',
      onClick: onClickSpent,
    },
  ]

  if (excSpent !== 0) {
    const isCredit = excSpent < 0
    steps.push({
      key: 'exc',
      label: 'Exc.',
      from: afterRegular,
      to: net,
      value: -excSpent,
      sign: true,
      color: isCredit ? 'var(--gain)' : 'var(--warn)',
      opacity: isCredit ? 0.85 : 1,
      valueColor: isCredit ? 'var(--gain)' : 'var(--warn)',
      labelColor: isCredit ? 'var(--gain)' : 'var(--warn)',
      onClick: onClickExceptional,
    })
  }

  const positive = net >= 0
  steps.push({
    key: 'net',
    label: positive ? 'Épargne' : 'Déficit',
    from: 0,
    to: net,
    value: net,
    sign: true,
    color: positive ? 'var(--gain)' : 'var(--loss)',
    valueColor: positive ? 'var(--gain)' : 'var(--loss)',
    labelColor: positive ? 'var(--gain)' : 'var(--loss)',
    bold: true,
  })

  const maxVal = Math.max(0, income, afterRegular, net, 100)
  const minVal = Math.min(0, income, afterRegular, net)
  const span = Math.max(maxVal - minVal, 100)

  const W = 320
  const TOP = 16
  const BASE = 62
  const LABEL_Y = 76
  const y = (v: number) => TOP + ((maxVal - v) / span) * (BASE - TOP)
  const yZero = y(0)

  const count = steps.length
  const barW = count === 4 ? 56 : 74
  const gap = count === 4 ? 20 : 28
  const totalW = count * barW + (count - 1) * gap
  const startX = (W - totalW) / 2

  return (
    <svg
      viewBox={`0 0 ${W} 82`}
      className="block h-auto w-full select-none"
      role="img"
      aria-label={`Cascade épargne réelle : ${fmt(net, true)}`}
    >
      {/* Axe zéro */}
      <line x1={6} y1={yZero} x2={W - 6} y2={yZero} stroke="var(--border)" />

      {steps.map((step, i) => {
        const bx = startX + i * (barW + gap)
        const cx = bx + barW / 2
        const yFrom = y(step.from)
        const yTo = y(step.to)
        const rawTop = Math.min(yFrom, yTo)
        const rawH = Math.abs(yTo - yFrom)
        const h = step.value === 0 ? 2 : Math.max(rawH, 3)
        const rectY = rawH < 3 ? Math.min(rawTop, BASE - 3) : rawTop
        const valueY = Math.max(10, rectY - 4)

        // Connecteur horizontal vers la barre suivante au niveau courant (`step.to`).
        const nextConnector =
          i < count - 1 ? (
            <line
              x1={bx + barW}
              y1={yTo}
              x2={bx + barW + gap}
              y2={yTo}
              stroke="var(--muted-foreground)"
              strokeOpacity={0.4}
              strokeDasharray="2 2"
            />
          ) : null

        const clickable = Boolean(step.onClick)

        return (
          <g
            key={step.key}
            className={clickable ? 'cursor-pointer' : undefined}
            role={clickable ? 'button' : undefined}
            tabIndex={clickable ? 0 : undefined}
            onClick={step.onClick}
            onKeyDown={(e) => {
              if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault()
                step.onClick?.()
              }
            }}
          >
            {nextConnector}
            <text
              x={cx}
              y={valueY}
              textAnchor="middle"
              fontSize={9.5}
              fontWeight={step.bold ? 600 : 500}
              fill={step.valueColor ?? 'var(--muted-foreground)'}
              className="num"
            >
              {fmt(step.value, step.sign)}
            </text>
            <rect
              x={bx}
              y={rectY}
              width={barW}
              height={h}
              rx={h < 5 ? 1.5 : 3}
              fill={step.color}
              fillOpacity={step.opacity ?? 1}
            />
            <text
              x={cx}
              y={LABEL_Y}
              textAnchor="middle"
              fontSize={9.5}
              fontWeight={step.bold ? 600 : 400}
              fill={step.labelColor ?? 'var(--muted-foreground)'}
            >
              {step.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
