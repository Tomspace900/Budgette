import { ACCOUNTS } from '../accounts'
import { computeMonth } from '../budget'
import { formatMonth } from '../budgetMonth'
import { resolveCategory, type Settings } from '../settings'
import type { Transaction } from '../types'

const euros = (cents: number) => (cents / 100).toFixed(2)

/** État financier du mois et historique complet, fournis au copilote comme contexte. */
export function buildChatContext(
  transactions: Transaction[],
  month: string,
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
  today: string,
): string {
  const b = computeMonth(transactions, month, settings, exceptionalIds)
  const names = new Map(settings.categories.map((c) => [c.id, c.name]))
  const categoryOf = (t: Transaction) => {
    if (t.flow === 'internal') return 'flux interne'
    if (t.isSalary) return 'Salaire'
    const resolution = resolveCategory(t, settings)
    if (!resolution) return ''
    const category = names.get(resolution.categoryId) ?? ''
    const line = settings.lines.find((l) => l.id === resolution.lineId)
    if (exceptionalIds.has(t.id)) return `${category} (exceptionnel, hors budget)`
    if (line) return `${category} (dépense prévue : ${line.name})`
    return t.account === 'bourso' ? `${category} (imprévu)` : category
  }
  const rows = transactions
    .filter((t) => t.budgetMonth === month)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => [t.date, ACCOUNTS[t.account].name, t.label, euros(t.amount), categoryOf(t)].join(' | '))

  return `Tu es le copilote budgétaire de Budgette, une application personnelle de suivi à trois comptes.
Réponds en français, de façon directe et chiffrée, en texte brut sans Markdown. Appuie-toi uniquement sur les données ci-dessous ; si une information manque, dis-le. Tu ne donnes pas de conseil en investissement.

Fonctionnement : le salaire arrive sur BoursoBank. En début de mois partent les dépenses prévues (loyer, abonnements…), une épargne vers le Livret A, un budget courses et sorties viré vers la carte Trade Republic, et un investissement vers le PEA. Ce qui reste sur BoursoBank est le « coussin » : tout débit imprévu l'entame. Les flux internes entre comptes sont neutres.

Date du jour : ${today}. Mois analysé : ${formatMonth(month)}${b.isTransition ? ' (mois de rodage, avant le démarrage du système)' : ''}.

Lignes du budget (réel / prévu, en euros) :
${b.lines.map((l) => `- ${l.name} : ${euros(l.actual)} / ${euros(l.target)}`).join('\n')}

Dépenses réelles par catégorie, tous comptes confondus :
${b.categories.map((c) => `- ${c.name} : ${euros(c.actual)}`).join('\n')}

Courses et sorties (carte) : ${euros(b.envelope.spent)} dépensés sur ${euros(b.envelope.target)}, reste ${euros(b.envelope.left)}.
${b.envelope.parts.map((p) => `- ${p.name} : ${euros(p.actual)} / ${euros(p.target)}`).join('\n')}

Coussin BoursoBank : reste ${euros(b.cushion.left)} pour ${euros(b.cushion.target)} prévus. Imprévus nets : ${euros(b.cushion.unplannedNet)} sur ${b.cushion.unplanned.length} opérations. Exceptionnel hors budget : ${euros(b.exceptional.total)}.
Livret A : net du mois ${euros(b.livret.net)}, matelas sanctuarisé ${euros(settings.livretFloor)}.
Tranches Livret A vers PEA : ${b.tranches.map((t) => `${t.label} ${t.month} ${t.done ? 'faite' : 'à faire'}`).join(', ')}.

Opérations du mois (date | compte | libellé | montant | catégorie) :
${rows.join('\n')}`
}
