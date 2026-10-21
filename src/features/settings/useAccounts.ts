import type { Account } from '@/domain/accounts'
import { useSettings } from '@/store/settings'

const NONE: Account[] = []

/** Comptes déclarés. */
export function useAccounts(): Account[] {
  return useSettings((s) => s.accounts) ?? NONE
}
