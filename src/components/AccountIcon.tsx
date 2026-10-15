import { type LucideIcon, PiggyBank, TrendingUp, Wallet } from 'lucide-react'
import { type Account, type AccountType, BANK_TEXT } from '@/domain/accounts'
import { cn } from '@/lib/utils'

const TYPE_ICON: Record<AccountType, LucideIcon> = {
  current: Wallet,
  savings: PiggyBank,
  investment: TrendingUp,
}

/** Icône d'un compte : sa forme dit le type (courant, épargne, placement), sa couleur la banque. */
export function AccountIcon({ account, className }: { account: Pick<Account, 'type' | 'bank'>; className?: string }) {
  const Icon = TYPE_ICON[account.type]
  return <Icon className={cn('size-3.5 shrink-0', BANK_TEXT[account.bank], className)} aria-hidden />
}
