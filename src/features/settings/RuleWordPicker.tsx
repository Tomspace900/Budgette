import { useMemo } from 'react'
import { extractRuleTokens } from '@/domain/merchants'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { findTokenRange, nextTokenRange } from './ruleWordRange'

/**
 * Sélecteur de mots du libellé d'une opération pour construire une règle « contient ».
 * Maintient une sélection contiguë synchronisée avec le champ texte `value`.
 */
export function RuleWordPicker({
  transaction,
  value,
  onChange,
}: {
  transaction: Pick<Transaction, 'label' | 'rawLabel'>
  value: string
  onChange: (next: string) => void
}) {
  const tokens = useMemo(() => extractRuleTokens(transaction), [transaction])
  if (tokens.length === 0) return null

  const range = findTokenRange(tokens, value)
  const toggle = (idx: number) => {
    const next = nextTokenRange(range, idx)
    onChange(next ? tokens.slice(next[0], next[1] + 1).join(' ') : '')
  }

  return (
    <div role="group" aria-label="Mots du libellé" className="flex flex-wrap gap-1.5 pt-0.5">
      {tokens.map((token, idx) => {
        const selected = range !== null && idx >= range[0] && idx <= range[1]
        return (
          <button
            key={`${idx}:${token}`}
            type="button"
            aria-pressed={selected}
            onClick={() => toggle(idx)}
            className={cn(
              'inline-flex h-7 items-center rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
              selected
                ? 'border-primary bg-primary text-primary-foreground hover:bg-primary/90'
                : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {token}
          </button>
        )
      })}
    </div>
  )
}
