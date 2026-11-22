import { type LucideIcon, PiggyBank, TrendingUp, Wallet } from 'lucide-react'
import type { Account, AccountType } from '@/domain/accounts'
import { bankTextClass } from '@/domain/banks'
import { cn } from '@/lib/utils'

const TYPE_ICON: Record<AccountType, LucideIcon> = {
  current: Wallet,
  savings: PiggyBank,
  investment: TrendingUp,
}

/** Icône d'un compte : sa forme dit le type (courant, épargne, placement), sa couleur la banque. */
export function AccountIcon({ account, className }: { account: Pick<Account, 'type' | 'bank'>; className?: string }) {
  const Icon = TYPE_ICON[account.type]
  return <Icon className={cn('size-3.5 shrink-0', bankTextClass(account.bank), className)} aria-hidden />
}
