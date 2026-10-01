import { cn } from '@/lib/utils'

export const inputClass =
  'h-8 rounded-lg border bg-transparent px-2 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 hover:border-ring focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40'

/** Saisie en euros (« 68,33 »), validée à la sortie du champ. */
export function MoneyInput({
  value,
  onChange,
  label,
  tone,
}: {
  value: number
  onChange: (cents: number) => void
  label?: string
  /** Un revenu s'affiche en vert, comme les montants entrants. */
  tone?: 'gain'
}) {
  const text = (value / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, useGrouping: false })
  return (
    <span className="relative shrink-0">
      <input
        // La clé réinitialise le champ quand la valeur change ailleurs (autre mois, curseur, remise à zéro).
        key={text}
        aria-label={label}
        inputMode="decimal"
        defaultValue={text}
        onBlur={(e) => {
          const parsed = Math.round(Number(e.target.value.replace(/\s/g, '').replace(',', '.')) * 100)
          if (Number.isFinite(parsed) && parsed >= 0) {
            if (parsed !== value) onChange(parsed)
          } else {
            e.target.value = text
          }
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className={cn(inputClass, 'num amount w-28 pr-6 text-right', tone === 'gain' && 'text-gain')}
      />
      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted-foreground">
        €
      </span>
    </span>
  )
}
