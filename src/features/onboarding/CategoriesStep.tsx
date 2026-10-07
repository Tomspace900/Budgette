import { CategoryIcon } from '@/components/CategoryIcon'
import { Picker } from '@/components/Picker'
import type { DraftCategory } from '@/domain/onboarding'
import { CATEGORY_GROUPS, FALLBACK, isRequiredCategory } from '@/domain/settings'
import { AddRow, Section } from '@/features/settings/parts'
import { cn } from '@/lib/utils'
import { useOnboarding } from '@/store/onboarding'
import { patchById, uid } from './lists'
import { Row, TextInput } from './parts'

export function CategoriesStep() {
  const draft = useOnboarding((s) => s.draft)
  const update = useOnboarding((s) => s.update)
  const { envelopes, categories } = draft
  const patchCategory = (id: string, change: Partial<DraftCategory>) =>
    update((d) => ({ ...d, categories: patchById(d.categories, id, change) }))
  const envelopeOptions = envelopes.map((e) => ({ value: e.id, label: e.name || 'Sans nom' }))

  return (
    <div className="space-y-6">
      <Section title="Enveloppes">
        {envelopes.map((envelope) => (
          <Row
            key={envelope.id}
            removeLabel={`Retirer ${envelope.name || 'cette enveloppe'}`}
            onRemove={
              envelopes.length > 1
                ? () =>
                    update((d) => {
                      const rest = d.envelopes.filter((e) => e.id !== envelope.id)
                      // Ses catégories rejoignent la première enveloppe restante.
                      const categories = d.categories.map((c) => (c.part === envelope.id ? { ...c, part: rest[0].id } : c))
                      return { ...d, envelopes: rest, categories }
                    })
                : undefined
            }
          >
            <TextInput
              label="Nom de l'enveloppe"
              placeholder="Essentiel"
              value={envelope.name}
              onChange={(name) => update((d) => ({ ...d, envelopes: patchById(d.envelopes, envelope.id, { name }) }))}
            />
          </Row>
        ))}
        <AddRow
          label="Nouvelle enveloppe"
          onClick={() => update((d) => ({ ...d, envelopes: [...d.envelopes, { id: uid(), name: '', amount: 0 }] }))}
        />
      </Section>

      {CATEGORY_GROUPS.map((group) => {
        const list = categories.filter((c) => group.natures.includes(c.nature))
        const nature = group.natures[0]
        return (
          <Section key={group.title} title={group.title}>
            {list.map((category) => {
              const required = isRequiredCategory(category.id)
              const on = category.enabled || required
              return (
                <Row key={category.id}>
                  <input
                    type="checkbox"
                    aria-label={`Garder ${category.name || 'cette catégorie'}`}
                    checked={on}
                    disabled={required}
                    onChange={(e) => patchCategory(category.id, { enabled: e.target.checked })}
                    className="size-4 shrink-0 accent-foreground disabled:opacity-50"
                  />
                  <CategoryIcon category={category} className={cn('size-4', !on && 'opacity-40')} />
                  <TextInput
                    label="Nom de la catégorie"
                    value={category.name}
                    disabled={!on}
                    onChange={(name) => patchCategory(category.id, { name })}
                    className="basis-24"
                  />
                  {category.nature === 'expense' && (
                    <Picker
                      size="sm"
                      label={`Enveloppe de ${category.name}`}
                      value={envelopes.some((e) => e.id === category.part) ? category.part! : (envelopes[0]?.id ?? '')}
                      onChange={(part) => patchCategory(category.id, { part })}
                      options={envelopeOptions}
                      muted={!on}
                      className="w-28"
                    />
                  )}
                </Row>
              )
            })}
            <AddRow
              label="Nouvelle catégorie"
              onClick={() =>
                update((d) => {
                  const added: DraftCategory = {
                    id: uid(),
                    name: '',
                    nature,
                    enabled: true,
                    ...(nature === 'expense' ? { part: d.categories.find((c) => c.id === FALLBACK)?.part ?? d.envelopes[0]?.id } : {}),
                  }
                  // « Divers » reste en fin des dépenses.
                  const at = nature === 'expense' ? d.categories.findIndex((c) => c.id === FALLBACK) : -1
                  return { ...d, categories: at === -1 ? [...d.categories, added] : d.categories.toSpliced(at, 0, added) }
                })
              }
            />
          </Section>
        )
      })}
    </div>
  )
}
