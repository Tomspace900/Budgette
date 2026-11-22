import { isTradeRepublicCsv, parseTradeRepublic, TR_INTERNAL_TYPES } from '../parsers/tradeRepublic'
import type { BankAdapter } from './types'

export const tradeRepublic: BankAdapter = {
  id: 'traderepublic',
  displayName: 'Trade Republic',
  dotClass: 'bg-foreground',
  textClass: 'text-foreground',
  matchesAspsp: (folded) => folded.includes('trade republic'),
  csv: {
    detect: isTradeRepublicCsv,
    parse: parseTradeRepublic,
  },
  eb: {
    connectorTypes: [],
  },
  internalBankTypes: TR_INTERNAL_TYPES,
}
