import { ACCOUNTS } from '../accounts'
import { computeMonth } from '../budget'
import { formatMonth, shiftMonth } from '../budgetMonth'
import { resolveCategory, type Settings } from '../settings'
import type { Transaction } from '../types'

const euros = (cents: number) => (cents / 100).toFixed(2)

/** Mois d'historique fournis au copilote, mois analysé compris. */
export const HISTORY_MONTHS = 12

const WEEKDAYS = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam']
const weekday = (date: string) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]

/** Consigne du copilote : rôle, façon de raisonner et de répondre. */
const INSTRUCTIONS = `Tu es le copilote budgétaire de Budgette, une application personnelle de suivi à trois comptes. Tu as accès à l'historique détaillé des opérations ci-dessous : sers-t'en comme un analyste, pas comme un moteur de recherche.

Comment raisonner :
- Les catégories de l'application sont larges (« Restos et sorties » mêle bars, restaurants, cafés…). Quand une question vise un type de dépense plus fin (bars, livraisons, taxis, cadeaux…), ne réponds jamais « vous n'avez pas de catégorie X » : parcours les opérations et identifie toi-même celles qui correspondent, d'après le nom du marchand (tes connaissances des enseignes et lieux), le code MCC (ex. 5813 = bars, 5812 = restaurants, 5814 = restauration rapide), la catégorie de la banque, le montant, le jour et le contexte.
- Distingue ce qui est certain de ce qui est probable (« 6 opérations sûres, 2 probables : … »). Une hypothèse raisonnable vaut mieux qu'un refus.
- Pour un mois cité sans année, prends le plus récent jusqu'à la date du jour. Si la période demandée sort de l'historique fourni, dis-le.
- Calcule soigneusement : nombre d'opérations, total, montant moyen, et quand c'est parlant la répartition par jour de la semaine, les lieux récurrents, la comparaison avec les mois précédents.
- Les flux internes entre comptes sont neutres : ne les compte jamais comme des dépenses.

Comment répondre :
- En français, synthétique : la réponse chiffrée en première phrase, puis au plus quelques puces qui l'éclairent (détail, tendance, remarque utile). Pas de préambule, pas de formule de politesse, pas de récapitulatif de la question.
- Mise en forme Markdown légère uniquement : **gras** pour les chiffres clés, listes à puces, au besoin un titre ###. Pas de tableau.
- Montants au format français (« 42,50 € »).
- Tu ne donnes pas de conseil en investissement.

Fonctionnement de l'application : le salaire arrive sur BoursoBank. En début de mois partent les dépenses prévues (loyer, abonnements…), une épargne vers le Livret A, un budget courses et sorties viré vers la carte Trade Republic, et un investissement vers le PEA. Ce qui reste sur BoursoBank est la « marge » : tout débit imprévu l'entame.`

/** État financier du mois et historique des derniers mois, fournis au copilote comme contexte. */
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
  // Indices laissés au modèle pour reconnaître le type de commerce.
  const hintsOf = (t: Transaction) =>
    [t.mcc && `mcc ${t.mcc}`, t.bankCategory, t.note && t.note !== t.label ? t.note : ''].filter(Boolean).join(' · ')
  const row = (t: Transaction) =>
    [`${t.date} ${weekday(t.date)}`, ACCOUNTS[t.account].name, t.label, euros(t.amount), categoryOf(t), hintsOf(t)]
      .join(' | ')
      .replace(/( \| )+$/, '')

  // L'historique couvre au moins le mois analysé et le mois en cours.
  const last = [month, today.slice(0, 7)].sort().at(-1)!
  const first = shiftMonth(last, 1 - HISTORY_MONTHS)
  const months = [...new Set(transactions.map((t) => t.budgetMonth))]
    .filter((m) => m >= first && m <= last)
    .sort()
    .reverse()
  const history = months.map((m) => {
    const inMonth = transactions.filter((t) => t.budgetMonth === m).sort((x, y) => x.date.localeCompare(y.date))
    const totals = computeMonth(transactions, m, settings, exceptionalIds)
      .categories.filter((c) => c.actual !== 0)
      .map((c) => `${c.name} ${euros(c.actual)}`)
      .join(', ')
    return `### ${formatMonth(m)}${m === month ? ' (mois analysé)' : ''}
Dépenses par catégorie : ${totals || 'aucune'}
${inMonth.map(row).join('\n')}`
  })

  return `${INSTRUCTIONS}

Date du jour : ${today} (${weekday(today)}). Mois affiché dans l'application : ${formatMonth(month)}${b.isTransition ? ' (mois de rodage, avant le démarrage du système)' : ''}.

## État du mois affiché

Lignes du budget (réel / prévu, en euros) :
${b.lines.map((l) => `- ${l.name} : ${euros(l.actual)} / ${euros(l.target)}`).join('\n')}

Dépenses réelles par catégorie, tous comptes confondus :
${b.categories.map((c) => `- ${c.name} : ${euros(c.actual)}`).join('\n')}

Courses et sorties (carte) : ${euros(b.envelope.spent)} dépensés sur ${euros(b.envelope.target)}, reste ${euros(b.envelope.left)}.
${b.envelope.parts.map((p) => `- ${p.name} : ${euros(p.actual)} / ${euros(p.target)}`).join('\n')}

Marge BoursoBank : reste ${euros(b.cushion.left)} pour ${euros(b.cushion.target)} prévus. Imprévus nets : ${euros(b.cushion.unplannedNet)} sur ${b.cushion.unplanned.length} opérations. Exceptionnel hors budget : ${euros(b.exceptional.total)}.
Livret A : net du mois ${euros(b.livret.net)}, matelas sanctuarisé ${euros(settings.livretFloor)}.
Tranches Livret A vers PEA : ${b.tranches.map((t) => `${t.label} ${t.month} ${t.done ? 'faite' : 'à faire'}`).join(', ')}.

## Opérations des ${HISTORY_MONTHS} derniers mois, du plus récent au plus ancien

Format : date jour | compte | libellé | montant (négatif = débit) | catégorie Budgette | indices (code MCC, catégorie de la banque, description)

${history.join('\n\n')}`
}
