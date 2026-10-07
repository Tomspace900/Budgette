import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { restart, useUpdate } from '@/store/update'

/** Fenêtre d'une nouvelle version installée : redémarrer maintenant, ou plus tard. */
export function UpdatePrompt() {
  const { waiting, later, version } = useUpdate()
  const [restarting, setRestarting] = useState(false)
  if (!waiting || later) return null
  return (
    <div
      role="status"
      className="pointer-events-auto w-full max-w-sm animate-in rounded-xl border bg-popover p-4 text-sm shadow-lg fade-in slide-in-from-bottom-2"
    >
      <p className="flex items-center gap-2 font-medium">
        <RefreshCw className="size-4 shrink-0" aria-hidden />
        {version ? `Budgette ${version} est disponible` : 'Nouvelle version disponible'}
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => useUpdate.setState({ later: true })}>
          Plus tard
        </Button>
        <Button
          size="sm"
          disabled={restarting}
          onClick={() => {
            setRestarting(true)
            void restart()
          }}
        >
          {restarting ? 'Redémarrage…' : 'Redémarrer'}
        </Button>
      </div>
    </div>
  )
}
