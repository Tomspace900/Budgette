import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { formatMonth } from '@/domain/budgetMonth'

interface MonthSwitcherProps {
  months: string[]
  month: string
  onChange: (month: string) => void
}

export function MonthSwitcher({ months, month, onChange }: MonthSwitcherProps) {
  const index = months.indexOf(month)
  const previous = months[index - 1]
  const next = months[index + 1]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select')) return
      if (e.key === 'ArrowLeft' && previous) onChange(previous)
      if (e.key === 'ArrowRight' && next) onChange(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [previous, next, onChange])

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Mois précédent"
        disabled={!previous}
        onClick={() => previous && onChange(previous)}
      >
        <ChevronLeft />
      </Button>
      <span
        key={month}
        className="min-w-24 animate-in text-center text-sm font-medium duration-300 fade-in sm:min-w-36"
      >
        {formatMonth(month)}
      </span>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Mois suivant"
        disabled={!next}
        onClick={() => next && onChange(next)}
      >
        <ChevronRight />
      </Button>
    </div>
  )
}
