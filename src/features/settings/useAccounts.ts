import { useMemo } from 'react'
import { type Account, knownAccounts } from '@/domain/accounts'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'

/** Comptes connus, réglages et opérations confondus. */
export function useAccounts(): Account[] {
  const stored = useSettings((s) => s.accounts)
  const transactions = useLedger((s) => s.transactions)
  return useMemo(() => knownAccounts(stored, transactions), [stored, transactions])
}
