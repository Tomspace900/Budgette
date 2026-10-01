import {
  ArrowLeftRight, Baby, Banknote, Beer, Bike, BookOpen, Briefcase, Car, Coffee, Dumbbell, Fuel, Gamepad2, Gift,
  GraduationCap, HeartPulse, Home, Landmark, type LucideIcon, Music, PawPrint, Percent, PiggyBank,
  Plane, Repeat, Shirt, ShoppingBag, ShoppingCart, Smartphone, Tag, Ticket, TrainFront, TrendingUp, Users,
  UtensilsCrossed, Wifi, Wrench, Zap,
} from 'lucide-react'
import { type CategoryIcon as IconName, categoryColor, categoryStyle } from '@/domain/categoryStyle'
import type { Category } from '@/domain/settings'
import { cn } from '@/lib/utils'

export const ICON_COMPONENTS: Record<IconName, LucideIcon> = {
  Home, ShoppingCart, UtensilsCrossed, Ticket, TrainFront, ShoppingBag, Plane, Repeat, HeartPulse,
  PiggyBank, Briefcase, Tag, Car, Fuel, Bike, Coffee, Beer, Dumbbell, Gamepad2, Music, BookOpen,
  GraduationCap, Shirt, Gift, PawPrint, Baby, Smartphone, Wifi, Zap, Wrench, Landmark, Users,
  Banknote, Percent, TrendingUp, ArrowLeftRight,
}

/**
 * Icône d'une catégorie, teintée de sa couleur. Purement décorative : le nom de la
 * catégorie doit toujours figurer à côté.
 */
export function CategoryIcon({
  category,
  className,
}: {
  category: Pick<Category, 'id' | 'icon' | 'color'> | undefined
  className?: string
}) {
  const { icon, color } = categoryStyle(category)
  const Icon = ICON_COMPONENTS[icon]
  return (
    <Icon
      aria-hidden
      className={cn('size-3.5 shrink-0', className)}
      style={{ color: categoryColor(color) }}
    />
  )
}
