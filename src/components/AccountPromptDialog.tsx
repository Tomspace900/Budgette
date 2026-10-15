import { Dialog } from '@base-ui/react/dialog'
import { useState } from 'react'
import { AccountIcon } from '@/components/AccountIcon'
import { inputClass } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import {
  type Account,
  type AccountChoice,
  type AccountProposal,
  ACCOUNT_TYPE_LABEL,
  type AccountType,
  BANK_NAME,
  freeAccountId,
} from '@/domain/accounts'
import { useBackToClose } from '@/lib/useBackToClose'
import { cn } from '@/lib/utils'
import { answerAccounts as close, useAccountPrompt } from '@/store/accountPrompt'

const NEW = ''
const TYPES = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((type) => ({
  value: type,
  label: ACCOUNT_TYPE_LABEL[type],
}))

interface Draft {
  /** Compte connu choisi, ou `NEW`. */
  target: string
  name: string
  type: AccountType
}

/** Comptes d'un relevé à confirmer à l'import, monté une fois dans l'application. */
export function AccountPromptDialog() {
  const { request, open } = useAccountPrompt()
  useBackToClose(open, () => close(null))
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && close(null)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-(--overlay) transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border bg-popover shadow-2xl transition duration-150 data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0">
          {/* Un formulaire neuf par relevé : la clé remet les choix à zéro. */}
          {request && <Form key={request.fileName} proposals={request.proposals} known={request.known} fileName={request.fileName} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Form({ proposals, known, fileName }: { proposals: AccountProposal[]; known: Account[]; fileName: string }) {
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    proposals.map(({ account, match }) => ({ target: match ?? NEW, name: account.name, type: account.type })),
  )
  const update = (i: number, patch: Partial<Draft>) => setDrafts((list) => list.map((d, j) => (j === i ? { ...d, ...patch } : d)))
  const valid = drafts.every((d) => d.target !== NEW || d.name.trim() !== '')

  const submit = () => {
    const taken = known.map((a) => a.id)
    const choices = proposals.map(({ account }, i): AccountChoice => {
      const d = drafts[i]
      if (d.target !== NEW) return { id: account.id, target: d.target }
      const id = freeAccountId(account.id, taken)
      taken.push(id)
      return { id: account.id, create: { ...account, id, name: d.name.trim().replace(/\s+/g, ' '), type: d.type } }
    })
    close(choices)
  }

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) submit()
      }}
    >
      <div className="px-5 pt-5">
        <Dialog.Title className="text-base font-medium">{proposals.length > 1 ? 'Comptes du relevé' : 'Compte du relevé'}</Dialog.Title>
        <Dialog.Description className="mt-1 truncate text-sm text-muted-foreground">{fileName}</Dialog.Description>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {proposals.map(({ account }, i) => {
          const d = drafts[i]
          const sameBank = known.filter((a) => a.bank === account.bank)
          return (
            <fieldset key={account.id} className="min-w-0 space-y-2 rounded-lg border p-3">
              <legend className="px-1 text-xs text-muted-foreground">
                {BANK_NAME[account.bank]}
                {account.number && <span className="num"> · …{account.number.slice(-4)}</span>}
              </legend>
              <Picker
                label="Compte"
                value={d.target}
                onChange={(target) => update(i, { target })}
                options={[
                  { value: NEW, label: 'Nouveau compte' },
                  ...sameBank.map((a) => ({ value: a.id, label: a.name, icon: <AccountIcon account={a} /> })),
                ]}
                className="w-full"
              />
              {d.target === NEW && (
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Nom du compte"
                    value={d.name}
                    onChange={(e) => update(i, { name: e.target.value })}
                    className={cn(inputClass, 'h-8 min-w-0 flex-1')}
                  />
                  <Picker
                    label="Type du compte"
                    value={d.type}
                    onChange={(type) => update(i, { type: type as AccountType })}
                    options={TYPES.map((t) => ({ ...t, icon: <AccountIcon account={{ type: t.value, bank: account.bank }} /> }))}
                    className="shrink-0"
                  />
                </div>
              )}
            </fieldset>
          )
        })}
      </div>
      <div className="flex justify-end gap-2 border-t px-5 py-3">
        <Button type="button" variant="ghost" onClick={() => close(null)}>
          Ne pas importer
        </Button>
        <Button type="submit" disabled={!valid}>
          Importer
        </Button>
      </div>
    </form>
  )
}
