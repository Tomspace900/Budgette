import { isBoursoCsv, parseBourso, readLabel } from '../parsers/bourso'
import type { BankAdapter } from './types'

export const boursobank: BankAdapter = {
  id: 'boursobank',
  displayName: 'BoursoBank',
  dotClass: 'bg-bourso',
  textClass: 'text-bourso',
  matchesAspsp: (folded) => folded.includes('bourso'),
  csv: {
    detect: isBoursoCsv,
    parse: parseBourso,
  },
  eb: {
    describe: (raw) => readLabel(raw),
    skipCardAccounts: true,
    connectorTypes: ['current'],
  },
}
