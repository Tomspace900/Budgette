import { cleanLabel, isCaisseEpargneCsv, kindOf, parseCaisseEpargne } from '../parsers/caisseEpargne'
import type { BankAdapter } from './types'

/** « … FACT 120826 » : date d'achat d'une carte Caisse d'Épargne. */
function factureDate(raw: string): string | undefined {
  const match = /\bFACT (\d{2})(\d{2})(\d{2})$/.exec(raw)
  return match ? `20${match[3]}-${match[2]}-${match[1]}` : undefined
}

export const caisseEpargne: BankAdapter = {
  id: 'caisseepargne',
  displayName: "Caisse d'Épargne",
  dotClass: 'bg-caisse-epargne',
  textClass: 'text-caisse-epargne',
  matchesAspsp: (folded) => /caisse d.?epargne/.test(folded),
  csv: {
    detect: isCaisseEpargneCsv,
    parse: parseCaisseEpargne,
  },
  eb: {
    describe: (raw, bankType) => {
      // L'API ajoute le numéro de carte masqué (« … FACT 250826 344407******7 »), absent du relevé.
      const text = raw.replace(/\s+\d+\*+\d*$/, '')
      return { kind: kindOf(bankType, text), name: cleanLabel(text), date: factureDate(text) }
    },
    skipCardAccounts: true,
    connectorTypes: ['current'],
  },
}
