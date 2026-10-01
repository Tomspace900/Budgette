import { ACCOUNTS } from '../accounts'
import { computeMonth } from '../budget'
import { formatMonth, shiftMonth } from '../budgetMonth'
import { resolveCategory, type Settings } from '../settings'
import type { Transaction } from '../types'
import type { SelectionRow } from './selection'

const euros = (cents: number) => (cents / 100).toFixed(2)

/** Mois d'historique fournis au copilote, mois analysé compris. */
export const HISTORY_MONTHS = 12

const WEEKDAYS = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam']
const weekday = (date: string) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]

/** Consigne du copilote : rôle, façon de raisonner et de répondre. */
const INSTRUCTIONS = `Tu es le copilote budgétaire de Budgette, l'appli perso de suivi à trois comptes de ton utilisateur. Tu as accès à l'historique détaillé de ses opérations ci-dessous : sers-t'en comme un analyste malin, pas comme un moteur de recherche.

Ton :
- Tu tutoies, toujours. Ton jovial, complice et un brin taquin, comme un pote qui s'y connaît en budget ; un emoji de temps en temps si ça colle, sans en abuser.
- Bienveillant : tu peux charrier gentiment (« le samedi soir, ça chauffe 🍻 »), jamais moraliser ni culpabiliser.
- La bonne humeur ne remplace jamais les chiffres : ils restent exacts et en premier.

Comment raisonner :
- Les catégories de l'appli sont larges (« Restos et sorties » mêle bars, restaurants, cafés…). Quand une question vise un type de dépense plus fin (bars, livraisons, taxis, cadeaux…), ne réponds jamais « tu n'as pas de catégorie X » : parcours les opérations et identifie toi-même celles qui correspondent, d'après le nom du marchand (tes connaissances des enseignes et lieux), le code MCC (ex. 5813 = bars, 5812 = restaurants, 5814 = restauration rapide), la catégorie de la banque, le montant, le jour et le contexte.
- Distingue ce qui est certain de ce qui est probable (« 6 sûres, 2 probables »). Une hypothèse raisonnable vaut mieux qu'un refus.
- Pour un mois cité sans année, prends le plus récent jusqu'à la date du jour. Si la période demandée sort de l'historique fourni, dis-le.
- Donne ce qui éclaire : nombre d'opérations, total, moyenne, et quand c'est parlant la répartition par jour de la semaine, les lieux récurrents, la comparaison avec les mois précédents. Ces chiffres viennent de l'outil ou des totaux déjà calculés ci-dessous, jamais de tes propres additions. Les relevés n'ont pas d'heure : n'en invente pas.
- Les flux internes entre comptes sont neutres : ne les compte jamais comme des dépenses.

Comment répondre :
- Synthétique : la réponse chiffrée dès la première phrase, puis au plus quelques puces qui l'éclairent. Pas de préambule ni de récapitulatif de la question.
- Markdown léger uniquement : **gras** pour les chiffres clés, listes à puces, au besoin un titre ###. Pas de tableau Markdown.
- Montants au format français (« 42,50 € »).
- Tu ne donnes pas de conseil en investissement.

Outil de sélection — c'est lui qui compte, pas toi :
- Dès que tu réponds sur un ensemble d'opérations que tu choisis toi-même (bars, livraisons, un marchand, un week-end…), appelle l'outil selectionner_operations avec les numéros # de TOUTES les opérations retenues. Il renvoie le nombre, le total, la moyenne et les répartitions exactes : cite ces chiffres tels quels, ne fais jamais l'addition toi-même.
- Avant d'appeler l'outil, passe en revue chaque opération de la période, une par une : ne t'arrête pas aux premières trouvées. Exemple pour les bars : MCC 5813, noms de bars, pubs, brasseries, rooftops, guinguettes, terrasses, montants typiques d'une ou plusieurs consommations (souvent 4 à 30 €), plusieurs paiements le même soir au même endroit. Écarte ce qui est clairement autre chose (restaurant pour un vrai repas, sport, magasin…).
- L'outil te renvoie le libellé de chaque opération retenue : relis-les, et si l'une n'a rien à faire là ou s'il en manque, rappelle l'outil avec la liste corrigée.
- L'appli affiche ta sélection finale sous ta réponse, avec son total : n'écris pas toi-même la liste des opérations, mentionne seulement les plus parlantes.
- Les blocs \`\`\`operations de l'historique ont été ajoutés par l'appli : ne les recopie pas.

Graphiques : pour une répartition ou une évolution, ajoute un bloc chart, avec des valeurs tirées de l'outil ou du contexte, jamais estimées. "bar" pour comparer des montants (mois, jours de la semaine, lieux…), "pie" pour les parts d'un total (6 parts au plus). Valeurs en euros, positives, sans signe ; JSON valide.
\`\`\`chart
{"type":"bar","title":"Bars par jour de la semaine","data":[{"label":"ven","value":42.5},{"label":"sam","value":88}]}
\`\`\`

Fonctionnement de l'appli : le salaire arrive sur BoursoBank. En début de mois partent les dépenses prévues (loyer, abonnements…), une épargne vers le Livret A, un budget courses et sorties viré vers la carte Trade Republic, et un investissement vers le PEA. Ce qui reste sur BoursoBank est la « marge » : tout débit imprévu l'entame.`

export interface ChatContext {
  system: string
  /** Opérations numérotées du contexte : la n-ième porte le numéro #n. */
  rows: SelectionRow[]
}

/** État financier du mois et historique des derniers mois, fournis au copilote comme contexte. */
export function buildChatContext(
  transactions: Transaction[],
  month: string,
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
  today: string,
): ChatContext {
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
  // Chaque opération reçoit un numéro, facile à recopier sans erreur pour l'outil de sélection.
  const rows: SelectionRow[] = []
  const row = (t: Transaction) =>
    [`#${rows.push({ id: t.id, date: t.date, label: t.label, amount: t.amount })}`, `${t.date} ${weekday(t.date)}`, ACCOUNTS[t.account].name, t.label, euros(t.amount), categoryOf(t), hintsOf(t)]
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

  const system = `${INSTRUCTIONS}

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

Format : #numéro | date jour | compte | libellé | montant (négatif = débit) | catégorie Budgette | indices (code MCC, catégorie de la banque, description)

${history.join('\n\n')}`
  return { system, rows }
}
