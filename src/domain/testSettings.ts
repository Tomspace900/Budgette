import { DEFAULT_SETTINGS, FALLBACK, type Rule, SALARY, type Settings } from './settings'

const planned = (plannedId: string, categoryId: string, words: string[]): Rule[] =>
  words.map((contains) => ({ id: `t-${plannedId}-${contains}`, categoryId, plannedId, contains }))

/**
 * Réglages des tests : une base vierge, plus des dépenses prévues et des règles comme un
 * utilisateur en crée. Jamais utilisés par l'application.
 */
export const TEST_SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  planned: [
    { id: 'rent', name: 'Loyer' },
    { id: 'loan', name: 'Crédit' },
    { id: 'gas', name: 'Énergie' },
    { id: 'telecom', name: 'Box et mobile' },
    { id: 'insurance', name: 'Assurances' },
    { id: 'commute', name: 'Abonnement transport' },
  ],
  rules: [
    { id: 't-salary', categoryId: SALARY, plannedId: 'salary', contains: 'ACME' },
    ...planned('gas', 'housing', ['EDF', 'ENGIE', 'TOTALENERGIES']),
    ...planned('telecom', 'subscriptions', ['BOUYGUES', 'ORANGE', 'SFR', 'FREE MOBILE']),
    ...planned('insurance', 'finance', ['MAIF', 'MACIF', 'MATMUT']),
    ...['RETRAIT DAB', 'LYDIA'].map((contains) => ({ id: `t-misc-${contains}`, categoryId: FALLBACK, contains })),
  ],
}
