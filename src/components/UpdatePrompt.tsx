import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { restart, useUpdate } from '@/store/update'

/** Au plus quelques nouveautés : le reste est dans Réglages → Compte. */
const MAX_NOTES = 4

/** Fenêtre d'une nouvelle version installée : redémarrer maintenant, ou plus tard. */
export function UpdatePrompt() {
  const { waiting, later, version, releases } = useUpdate()
  const [restarting, setRestarting] = useState(false)
  if (!waiting || later) return null
  const notes = releases.flatMap((r) => r.notes)
  return (
    <div
      role="status"
      className="pointer-events-auto w-full max-w-sm animate-in rounded-xl border bg-popover p-4 text-sm shadow-lg fade-in slide-in-from-bottom-2"
    >
      <p className="flex items-center gap-2 font-medium">
        <RefreshCw className="size-4 shrink-0" aria-hidden />
        {version ? `Budgette ${version} est disponible` : 'Nouvelle version disponible'}
      </p>
      {notes.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
          {notes.slice(0, MAX_NOTES).map((note) => (
            <li key={note}>{note}</li>
          ))}
          {notes.length > MAX_NOTES && <li className="list-none">+{notes.length - MAX_NOTES} autres</li>}
        </ul>
      )}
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
