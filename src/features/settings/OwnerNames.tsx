import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { inputClass } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { removeWithUndo, useSettings } from '@/store/settings'
import { Section } from './parts'

/** Mes noms : un virement dont le libellé en porte un est à moi, et devient interne avec son miroir. */
export function OwnerNames() {
  // Sélectionner `s.ownerNames ?? []` créerait un tableau neuf à chaque lecture : rendu sans fin.
  const names = useSettings((s) => s.ownerNames) ?? []
  const setOwnerNames = useSettings((s) => s.setOwnerNames)
  const [draft, setDraft] = useState('')
  const add = () => {
    const name = draft.trim().replace(/\s+/g, ' ')
    if (name === '') return
    if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) setOwnerNames([...names, name])
    setDraft('')
  }
  return (
    <Section title="Mes noms · virements internes">
      {names.map((name) => (
        <div key={name} className="flex min-h-12 items-center gap-3 px-3 text-sm">
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Retirer ${name}`}
            onClick={() =>
              removeWithUndo(`« ${name} » retiré`, () =>
                setOwnerNames((useSettings.getState().ownerNames ?? []).filter((n) => n !== name)),
              )
            }
          >
            <X />
          </Button>
        </div>
      ))}
      <form
        className="flex items-center gap-2 px-3 py-2"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input
          aria-label="Ajouter un nom"
          placeholder="Prénom Nom"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className={cn(inputClass, 'h-9 min-w-0 flex-1')}
        />
        <Button type="submit" variant="secondary" size="sm" disabled={draft.trim() === ''}>
          <Plus /> Ajouter
        </Button>
      </form>
    </Section>
  )
}
