import { type Targets, targetsFor } from '@/domain/settings'
import { useSettings } from '@/store/settings'

/** Cibles du budget, datées du mois de départ : le démarrage règle tout à partir de lui. */
export function useStartTargets() {
  const settings = useSettings()
  const targets = targetsFor(settings, settings.startMonth)
  const change = (fn: (targets: Targets) => Targets) => settings.setTargets(settings.startMonth, fn)
  return { settings, targets, change }
}
