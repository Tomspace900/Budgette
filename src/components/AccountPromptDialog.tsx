import { Dialog } from '@base-ui/react/dialog'
import { useState } from 'react'
import { AccountIcon } from '@/components/AccountIcon'
import { inputClass } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import {
  type Account,
  ACCOUNT_TYPE_LABEL,
  type AccountType,
  BANK_NAME,
  candidateAccounts,
  type StatementAccount,
} from '@/domain/accounts'
import { useBackToClose } from '@/lib/useBackToClose'
import { cn } from '@/lib/utils'
import { type AccountChoice, answerAccounts as close, useAccountPrompt } from '@/store/accountPrompt'

const NEW = ''
const TYPES = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((type) => ({
  value: type,
  label: ACCOUNT_TYPE_LABEL[type],
}))

interface Draft {
  /** Compte déclaré choisi, ou `NEW` pour en déclarer un. */
  target: string
  name: string
  type: AccountType
}

/** Comptes inconnus d'un relevé, à rattacher à l'import ; monté une fois dans l'application. */
export function AccountPromptDialog() {
  const { request, open } = useAccountPrompt()
  useBackToClose(open, () => close(null))
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && close(null)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-(--overlay) transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border bg-popover shadow-2xl transition duration-150 data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0">
          {/* Un formulaire neuf par relevé : la clé remet les choix à zéro. */}
          {request && <Form key={request.fileName} unknown={request.unknown} accounts={request.accounts} fileName={request.fileName} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Form({ unknown, accounts, fileName }: { unknown: StatementAccount[]; accounts: Account[]; fileName: string }) {
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    unknown.map((s) => {
      const candidates = candidateAccounts(s, accounts)
      return {
        // Le seul compte possible est proposé, jamais choisi d'office : l'import le confirme.
        target: candidates.length === 1 ? candidates[0].id : NEW,
        name: s.name ?? BANK_NAME[s.bank],
        type: s.type ?? 'current',
      }
    }),
  )
  const update = (i: number, patch: Partial<Draft>) => setDrafts((list) => list.map((d, j) => (j === i ? { ...d, ...patch } : d)))
  const chosen = drafts.filter((d) => d.target !== NEW).map((d) => d.target)
  // Un compte déclaré ne reçoit qu'un compte du relevé : il n'a qu'un numéro.
  const valid = drafts.every((d) => d.target !== NEW || d.name.trim() !== '') && new Set(chosen).size === chosen.length

  const submit = () =>
    close(
      unknown.map((s, i): AccountChoice => {
        const d = drafts[i]
        if (d.target !== NEW) return { key: s.key, account: d.target }
        const name = d.name.trim().replace(/\s+/g, ' ')
        return { key: s.key, declare: { bank: s.bank, type: d.type, name, ...(s.number ? { number: s.number } : {}) } }
      }),
    )

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) submit()
      }}
    >
      <div className="px-5 pt-5">
        <Dialog.Title className="text-base font-medium">{unknown.length > 1 ? 'Comptes inconnus' : 'Compte inconnu'}</Dialog.Title>
        <Dialog.Description className="mt-1 truncate text-sm text-muted-foreground">{fileName}</Dialog.Description>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {unknown.map((s, i) => {
          const d = drafts[i]
          return (
            <fieldset key={s.key} className="min-w-0 space-y-2 rounded-lg border p-3">
              <legend className="px-1 text-xs text-muted-foreground">
                {BANK_NAME[s.bank]}
                {s.number ? <span className="num"> · {s.number}</span> : ' · sans numéro'}
                {s.type && ` · ${ACCOUNT_TYPE_LABEL[s.type]}`}
              </legend>
              <Picker
                label="Compte"
                value={d.target}
                onChange={(target) => update(i, { target })}
                options={[
                  { value: NEW, label: 'Déclarer un compte' },
                  ...candidateAccounts(s, accounts).map((a) => ({ value: a.id, label: a.name, icon: <AccountIcon account={a} /> })),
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
                    options={TYPES.map((t) => ({ ...t, icon: <AccountIcon account={{ type: t.value, bank: s.bank }} /> }))}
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
