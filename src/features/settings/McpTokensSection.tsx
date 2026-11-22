import { useMutation, useQuery } from 'convex/react'
import { Check, Copy, KeyRound, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { Loader } from '@/components/Loader'
import { Button } from '@/components/ui/button'
import { convexSiteUrl } from '@/lib/convex'
import { cn } from '@/lib/utils'
import { confirm } from '@/store/confirm'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'

type Scope = 'read' | 'write'

const SCOPE_LABEL: Record<Scope, string> = {
  read: 'Lecture',
  write: 'Lecture + écriture',
}

const day = (time: number) =>
  new Date(time).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

function configSnippet(token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        budgette: {
          url: `${convexSiteUrl}/api/mcp`,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    },
    null,
    2,
  )
}

/** Gestion des jetons d'accès MCP, dans Réglages → Compte. */
export function McpTokensSection() {
  const list = useQuery(api.mcpTokens.list)
  const create = useMutation(api.mcpTokens.create)
  const revoke = useMutation(api.mcpTokens.revoke)

  const [name, setName] = useState('')
  const [scope, setScope] = useState<Scope>('read')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ name: string; scope: Scope; token: string } | null>(null)
  const [copied, setCopied] = useState<'token' | 'snippet' | null>(null)

  const copy = async (kind: 'token' | 'snippet', value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(kind)
      toast(kind === 'token' ? 'Jeton copié' : 'Configuration copiée')
    } catch {
      toast('Copie impossible', { tone: 'error' })
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    setPending(true)
    setError(null)
    try {
      const res = await create({ name: trimmed, scope })
      setCreated({ name: trimmed, scope, token: res.token })
      setCopied(null)
      setName('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Création impossible.')
    } finally {
      setPending(false)
    }
  }

  const snippet = created ? configSnippet(created.token) : ''

  return (
    <section>
      <h2 className="text-sm font-medium">Accès MCP</h2>
      <div className="mt-2 divide-y rounded-xl border bg-card py-1">
        {created && (
          <div className="space-y-2.5 bg-accent/40 px-3 py-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium">{created.name}</span>
                <span className="shrink-0 rounded border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground">
                  {SCOPE_LABEL[created.scope]}
                </span>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setCreated(null)}>
                <X className="size-3.5" /> Fermer
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <code className="num min-w-0 flex-1 overflow-x-auto rounded-lg border bg-background px-2.5 py-1.5 text-xs">
                {created.token}
              </code>
              <Button variant="secondary" size="sm" onClick={() => void copy('token', created.token)}>
                {copied === 'token' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                Copier
              </Button>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Configuration JSON</span>
                <Button variant="ghost" size="sm" onClick={() => void copy('snippet', snippet)}>
                  {copied === 'snippet' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  Copier
                </Button>
              </div>
              <pre className="num overflow-x-auto rounded-lg border bg-background px-2.5 py-2 text-xs">{snippet}</pre>
            </div>
          </div>
        )}

        {list?.map((token) => {
          const revoked = token.revokedAt !== undefined
          return (
            <div key={token._id} className={cn('flex items-center gap-3 px-3 py-2 text-sm', revoked && 'opacity-55')}>
              <KeyRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate">{token.name}</p>
                  <span className="num text-xs text-muted-foreground">{token.prefix}…</span>
                  <span className="rounded border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    {SCOPE_LABEL[token.scope]}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Créé le {day(token.createdAt)}
                  {token.lastUsedAt !== undefined && ` · utilisé le ${day(token.lastUsedAt)}`}
                  {token.revokedAt !== undefined && ` · révoqué le ${day(token.revokedAt)}`}
                </p>
              </div>
              {!revoked && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Révoquer le jeton ${token.name}`}
                  className="text-muted-foreground"
                  onClick={async () => {
                    const confirmed = await confirm({
                      title: `Révoquer le jeton « ${token.name} » ?`,
                      description: 'Les clients MCP utilisant ce jeton seront immédiatement déconnectés.',
                      confirmLabel: 'Révoquer',
                    })
                    if (confirmed) void revoke({ tokenId: token._id })
                  }}
                >
                  <Trash2 />
                </Button>
              )}
            </div>
          )
        })}

        {list?.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">Aucun jeton pour l'instant.</p>}

        <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nom du jeton"
            aria-label="Nom du jeton"
            maxLength={80}
            className="h-8 min-w-40 flex-1 rounded-lg border bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as Scope)}
            aria-label="Portée du jeton"
            className="h-8 rounded-lg border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="read">Lecture</option>
            <option value="write">Lecture + écriture</option>
          </select>
          <Button type="submit" variant="secondary" size="sm" disabled={pending || !name.trim()}>
            {pending ? <Loader /> : <KeyRound />}
            Créer
          </Button>
          {error && (
            <p role="alert" className="w-full text-xs text-loss">
              {error}
            </p>
          )}
        </form>
      </div>
    </section>
  )
}
