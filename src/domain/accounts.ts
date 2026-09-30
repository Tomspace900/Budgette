import type { AccountId } from './types'

export const ACCOUNTS: Record<AccountId, { name: string; short: string }> = {
  bourso: { name: 'BoursoBank', short: 'Bourso' },
  livretA: { name: 'Livret A', short: 'Livret A' },
  tr: { name: 'Trade Republic', short: 'TR' },
  pea: { name: 'PEA', short: 'PEA' },
}
