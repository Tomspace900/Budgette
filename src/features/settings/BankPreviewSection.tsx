import { useAction, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ChevronDown } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { ACCOUNT_TYPE_LABEL, KIND_LABEL } from '@/domain/accounts'
import { type BankPreview, type BankPreviewAccount, isPending, statementTwins } from '@/domain/enableBanking'
import type { Transaction } from '@/domain/types'
import { errorMessage } from '@/features/copilot/errors'
import { takeBankReturn } from '@/lib/bankReturn'
import { convex } from '@/lib/convex'
import { downloadText } from '@/lib/download'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'
import { Section } from './parts'

type Available = FunctionReturnType<typeof api.banks.available>[number]

/** Dernière lecture, gardée en mémoire seulement : un rechargement l'oublie. */
const usePreview = create<{ preview: BankPreview | null; set: (preview: BankPreview | null) => void }>((set) => ({
  preview: null,
  set: (preview) => set({ preview }),
}))

const day = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })
const moment = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

/** Retour de la banque après l'autorisation (lu au chargement, `lib/bankReturn.ts`) : première lecture. */
function useBankReturn(onRead: (preview: BankPreview) => void, setBusy: (busy: boolean) => void) {
  useEffect(() => {
    const back = takeBankReturn()
    if (!back) return
    if (!back.code) {
      toast(`La banque n'a pas donné accès${back.error ? ` : ${back.error}` : ''}.`, { tone: 'error' })
      return
    }
    const { code, state } = back
    setBusy(true)
    convex
      .action(api.banks.complete, { code, state })
      .then((preview: BankPreview) => onRead(preview))
      .catch((e: unknown) => toast(errorMessage(e), { tone: 'error' }))
      .finally(() => setBusy(false))
  }, [onRead, setBusy])
}

/**
 * Banque reliée par Enable Banking, en lecture seule : comptes, soldes et opérations reçus,
 * affichés à côté des relevés CSV sans rien enregistrer.
 */
export function BankPreviewSection() {
  const status = useQuery(api.banks.status, {})
  const { preview, set } = usePreview()
  const [busy, setBusy] = useState(false)
  const [banks, setBanks] = useState<Available[] | null>(null)
  const listBanks = useAction(api.banks.available)
  const start = useAction(api.banks.start)
  const reread = useAction(api.banks.reread)
  const close = useAction(api.banks.close)
  useBankReturn(set, setBusy)

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await task()
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  if (status === undefined) return null
  const action = !status.configured ? undefined : (
    <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(async () => setBanks(await listBanks({})))}>
      Lire une banque
    </Button>
  )

  return (
    <Section title="Banque reliée · lecture seule" action={action}>
      {!status.configured && (
        <p className="px-3 py-3 text-sm text-muted-foreground">
          Enable Banking n'est pas configuré (ENABLE_BANKING_APP_ID, ENABLE_BANKING_PRIVATE_KEY).
        </p>
      )}
      {banks && (
        <div className="px-3 py-3 text-sm">
          <p className="text-xs text-muted-foreground">
            Retour attendu sur <span className="num">{status.redirectUrl}</span>
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {banks.map((b) => (
              <li key={`${b.name}:${b.country}`}>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => window.location.assign(await start({ name: b.name, country: b.country })))
                  }
                >
                  {b.name}
                  {b.beta && <span className="text-muted-foreground">β</span>}
                </Button>
              </li>
            ))}
            {banks.length === 0 && <li className="text-muted-foreground">Aucune banque lisible proposée.</li>}
          </ul>
        </div>
      )}
      {busy && !banks && <p className="px-3 py-3 text-sm text-muted-foreground">Lecture de la banque…</p>}
      {preview && (
        <PreviewView
          preview={preview}
          busy={busy}
          onReread={() =>
            void run(async () => {
              const { sessionId, aspsp, bank, validUntil, accounts } = preview
              set(await reread({ sessionId, aspsp, bank, validUntil, accounts: accounts.map((a) => a.raw) }))
            })
          }
          onClose={() =>
            void run(async () => {
              await close({ sessionId: preview.sessionId })
              set(null)
              toast('Accès à la banque rendu')
            })
          }
        />
      )}
    </Section>
  )
}

function PreviewView({
  preview,
  busy,
  onReread,
  onClose,
}: {
  preview: BankPreview
  busy: boolean
  onReread: () => void
  onClose: () => void
}) {
  const download = () =>
    downloadText(`enable-banking-${preview.readAt.slice(0, 16).replace(/[:T]/g, '-')}.json`, JSON.stringify(preview, null, 2), 'application/json')
  return (
    <div className="space-y-3 px-3 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {preview.aspsp.name} · lu le <span className="num">{moment(preview.readAt)}</span> · du{' '}
          <span className="num">{day(preview.from)}</span> au <span className="num">{day(preview.to)}</span> · accès jusqu'au{' '}
          <span className="num">{moment(preview.validUntil)}</span>
        </p>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" disabled={busy} onClick={onReread}>
            Relire
          </Button>
          <Button variant="ghost" size="sm" onClick={download}>
            JSON
          </Button>
          <Button variant="destructive" size="sm" disabled={busy} onClick={onClose}>
            Rendre l'accès
          </Button>
        </div>
      </div>
      {preview.accounts.length === 0 && <p className="text-muted-foreground">Aucun compte dans la session.</p>}
      {preview.accounts.map((account) => (
        <AccountPreview key={account.uid} account={account} />
      ))}
    </div>
  )
}

function AccountPreview({ account }: { account: BankPreviewAccount }) {
  const [open, setOpen] = useState(false)
  const statements = useLedger((s) => s.transactions)
  const rows = account.transactions
  const twins = useMemo(() => {
    const read = rows.flatMap((r) => (r.tx ? [r.tx] : []))
    const found = statementTwins(read, statements)
    return new Map(read.map((t, i) => [t.id, found[i]]))
  }, [rows, statements])
  const pending = rows.filter((r) => isPending(r.raw)).length
  const unreadable = rows.filter((r) => !r.tx).length
  const matched = [...twins.values()].filter(Boolean).length
  const { proposal } = account

  return (
    <div className="rounded-lg border">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer items-start gap-2 px-3 py-2 text-left hover:bg-accent"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate">
            {proposal.name}
            {account.card && <span className="text-muted-foreground"> · carte</span>}
          </span>
          <span className="block text-xs text-muted-foreground">
            {ACCOUNT_TYPE_LABEL[proposal.type]}
            {account.raw.cash_account_type && ` · ${account.raw.cash_account_type}`}
            {proposal.number && (
              <>
                {' · '}
                <span className="num">…{proposal.number.slice(-4)}</span>
              </>
            )}
            {' · '}
            <span className="num">{rows.length}</span> opérations
            {pending > 0 && `, ${pending} en attente`}
            {unreadable > 0 && `, ${unreadable} illisibles`}
            {`, ${matched} dans les relevés`}
          </span>
          {account.error && <span className="block text-xs text-destructive">{account.error}</span>}
        </span>
        {account.closing && (
          <span className="text-right text-xs">
            <Amount cents={account.closing.amount} className="block text-sm" />
            <span className="num text-muted-foreground">{day(account.closing.asOf)}</span>
          </span>
        )}
        <ChevronDown className={cn('mt-1 size-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <ul className="divide-y border-t">
          {rows.map((row, i) => (
            <OperationPreview key={i} raw={row.raw} tx={row.tx} twin={row.tx ? twins.get(row.tx.id) : undefined} />
          ))}
        </ul>
      )}
    </div>
  )
}

function OperationPreview({ raw, tx, twin }: { raw: BankPreviewAccount['transactions'][number]['raw']; tx?: Transaction; twin?: Transaction }) {
  const reference = raw.entry_reference ?? raw.transaction_id
  return (
    <li className="space-y-0.5 px-3 py-2 text-xs">
      <p className="flex items-baseline gap-2 text-sm">
        <span className="min-w-0 flex-1 truncate">{tx ? tx.label : 'Illisible'}</span>
        {tx && <Amount cents={tx.amount} tone="auto" />}
      </p>
      <p className="text-muted-foreground">
        {isPending(raw) && <span className="text-warn">En attente · </span>}
        {tx && `${KIND_LABEL[tx.kind]} · `}
        compta <span className="num">{raw.booking_date ? day(raw.booking_date) : '—'}</span> · valeur{' '}
        <span className="num">{raw.value_date ? day(raw.value_date) : '—'}</span> · opération{' '}
        <span className="num">{raw.transaction_date ? day(raw.transaction_date) : '—'}</span>
        {tx && tx.date !== tx.bookedOn && (
          <>
            {' '}
            → retenue <span className="num">{day(tx.date)}</span>
          </>
        )}
      </p>
      <p className="num break-all text-muted-foreground">{(raw.remittance_information ?? []).join(' | ') || raw.note || '—'}</p>
      <p className="num break-all text-muted-foreground">réf. {reference ?? 'aucune'}</p>
      <p className={cn('break-all', twin ? 'text-muted-foreground' : 'text-warn')}>
        {twin ? (
          <>
            Relevé : <span className="num">{twin.rawLabel}</span>
            {twin.date !== tx?.date && (
              <>
                {' '}
                (<span className="num">{day(twin.date)}</span>)
              </>
            )}
          </>
        ) : (
          'Pas dans les relevés'
        )}
      </p>
    </li>
  )
}
