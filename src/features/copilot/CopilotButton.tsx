import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { toggleCopilot, useCopilot } from '@/store/copilot'

/**
 * Accès direct au copilote, dans l'en-tête. L'étincelle pulse pendant qu'une réponse s'écrit ;
 * une pastille signale une réponse arrivée volet fermé.
 */
export function CopilotButton() {
  const { open, busy, unread } = useCopilot()
  const label = unread ? 'Budgette : nouvelle réponse' : busy ? 'Budgette : réponse en cours' : 'Demander à Budgette'
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-pressed={open}
      title={label}
      onClick={toggleCopilot}
      className={cn('relative text-ai hover:text-ai', open && 'bg-ai/10')}
    >
      <Sparkles className={cn(busy && 'animate-pulse')} />
      {unread && (
        <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-ai ring-2 ring-background" aria-hidden />
      )}
    </Button>
  )
}
