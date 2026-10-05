import type { Category } from './settings'

/**
 * Palette des catégories : huit teintes validées, plus un gris neutre. Les valeurs ci-dessous
 * sont celles du thème sombre ; `src/index.css` en définit les deux versions (`--cat-*`), que
 * l'interface utilise via `categoryColor` pour suivre le thème.
 * Les catégories, plus nombreuses, se partagent donc neuf couleurs : c'est l'icône qui identifie une
 * catégorie, la couleur ne fait que regrouper. Le nom reste toujours affiché à côté.
 */
export const CATEGORY_COLORS = {
  blue: '#3987e5',
  orange: '#d95926',
  aqua: '#199e70',
  yellow: '#c98500',
  magenta: '#d55181',
  green: '#008300',
  violet: '#9085e9',
  red: '#e66767',
  gray: '#8b8b93',
} as const

export type CategoryColor = keyof typeof CATEGORY_COLORS

/** Couleur CSS d'une teinte, adaptée au thème clair ou sombre. */
export function categoryColor(color: CategoryColor): string {
  return `var(--cat-${color})`
}

/** Icônes Lucide proposées dans les réglages ; le composant de rendu en tient la correspondance. */
export const CATEGORY_ICONS = [
  'Home', 'ShoppingCart', 'UtensilsCrossed', 'Ticket', 'TrainFront', 'ShoppingBag', 'Plane',
  'Repeat', 'HeartPulse', 'PiggyBank', 'Briefcase', 'Tag', 'Car', 'Fuel', 'Bike', 'Coffee',
  'Beer', 'Dumbbell', 'Gamepad2', 'Music', 'BookOpen', 'GraduationCap', 'Shirt', 'Gift',
  'PawPrint', 'Baby', 'Smartphone', 'Wifi', 'Zap', 'Wrench', 'Landmark', 'Users',
  'Banknote', 'Percent', 'TrendingUp', 'ArrowLeftRight',
] as const

export type CategoryIcon = (typeof CATEGORY_ICONS)[number]

const DEFAULTS: Record<string, { icon: CategoryIcon; color: CategoryColor }> = {
  housing: { icon: 'Home', color: 'blue' },
  daily: { icon: 'ShoppingCart', color: 'aqua' },
  outings: { icon: 'UtensilsCrossed', color: 'orange' },
  leisure: { icon: 'Ticket', color: 'violet' },
  transport: { icon: 'TrainFront', color: 'yellow' },
  shopping: { icon: 'ShoppingBag', color: 'magenta' },
  travel: { icon: 'Plane', color: 'green' },
  subscriptions: { icon: 'Repeat', color: 'red' },
  health: { icon: 'HeartPulse', color: 'magenta' },
  finance: { icon: 'PiggyBank', color: 'aqua' },
  kids: { icon: 'Baby', color: 'yellow' },
  taxes: { icon: 'Landmark', color: 'violet' },
  // Catégorie des anciennes bases vierges, encore présente dans des réglages enregistrés.
  work: { icon: 'Briefcase', color: 'blue' },
  giftsOut: { icon: 'Gift', color: 'red' },
  misc: { icon: 'Tag', color: 'gray' },
  benefits: { icon: 'Landmark', color: 'green' },
  giftsIn: { icon: 'Gift', color: 'green' },
  otherIncome: { icon: 'Banknote', color: 'green' },
  salary: { icon: 'Banknote', color: 'green' },
  interest: { icon: 'Percent', color: 'green' },
  investment: { icon: 'TrendingUp', color: 'violet' },
  savings: { icon: 'PiggyBank', color: 'aqua' },
  internal: { icon: 'ArrowLeftRight', color: 'gray' },
}

/** Icône et couleur d'une catégorie : son choix enregistré, sinon sa valeur par défaut, sinon un repli neutre. */
export function categoryStyle(category: Pick<Category, 'id' | 'icon' | 'color'> | undefined): {
  icon: CategoryIcon
  color: CategoryColor
} {
  const fallback = (category && DEFAULTS[category.id]) || { icon: 'Tag' as const, color: 'gray' as const }
  const icon = CATEGORY_ICONS.find((name) => name === category?.icon) ?? fallback.icon
  const color = category?.color && category.color in CATEGORY_COLORS ? (category.color as CategoryColor) : fallback.color
  return { icon, color }
}
