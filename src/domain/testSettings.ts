import type { Account } from './accounts'
import { DEFAULT_SETTINGS, FALLBACK, type Rule, SALARY, type Settings } from './settings'

const planned = (plannedId: string, categoryId: string, words: string[]): Rule[] =>
  words.map((contains) => ({ id: `t-${plannedId}-${contains}`, categoryId, plannedId, contains }))

/** Comptes déclarés des tests, aux identifiants courts que leurs opérations portent. */
export const TEST_ACCOUNTS: Account[] = [
  { id: 'bourso', bank: 'boursobank', type: 'current', name: 'BoursoBank', number: '00012345678' },
  { id: 'livretA', bank: 'boursobank', type: 'savings', name: 'Livret A', number: '00087654321' },
  { id: 'tr', bank: 'traderepublic', type: 'current', name: 'Trade Republic' },
  { id: 'pea', bank: 'traderepublic', type: 'investment', name: 'PEA' },
  { id: 'ce', bank: 'caisseepargne', type: 'current', name: "Caisse d'Épargne", number: '00011122233' },
]

/**
 * Réglages des tests : une base vierge, plus des dépenses prévues et des règles comme un
 * utilisateur en crée. Jamais utilisés par l'application.
 */
export const TEST_SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  accounts: TEST_ACCOUNTS,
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
