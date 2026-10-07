import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { inputClass } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useSettings } from '@/store/settings'

/**
 * Le nom, et ses autres écritures. Seuls les noms non vides s'enregistrent : un nom vide
 * reconnaîtrait n'importe quel virement comme interne.
 */
export function NameQuestion({ onNext }: { onNext: () => void }) {
  const setOwnerNames = useSettings((s) => s.setOwnerNames)
  const [names, setNames] = useState<string[]>(() => {
    const saved = useSettings.getState().ownerNames ?? []
    return saved.length ? saved : ['']
  })
  const change = (next: string[]) => {
    setNames(next)
    const kept = next.map((n) => n.trim().replace(/\s+/g, ' ')).filter(Boolean)
    setOwnerNames([...new Set(kept)])
  }
  return (
    <div className="space-y-3">
      {names.map((name, i) => (
        <div key={i} className="flex items-center gap-2">
          <input
            aria-label={i === 0 ? 'Ton nom' : 'Autre écriture de ton nom'}
            placeholder={i === 0 ? 'Camille Dupont' : 'DUPONT CAMILLE'}
            value={name}
            autoFocus={i === names.length - 1}
            onChange={(e) => change(names.map((n, j) => (j === i ? e.target.value : n)))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim()) onNext()
            }}
            className={cn(inputClass, 'h-12 min-w-0 flex-1 text-lg')}
          />
          {names.length > 1 && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Retirer ${name || 'cette écriture'}`}
              onClick={() => change(names.filter((_, j) => j !== i))}
            >
              <X />
            </Button>
          )}
        </div>
      ))}
      <Button variant="ghost" size="sm" onClick={() => setNames([...names, ''])} disabled={names.some((n) => !n.trim())}>
        <Plus /> Une autre écriture
      </Button>
    </div>
  )
}
