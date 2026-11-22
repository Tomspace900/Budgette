import { CheckCircle2, Minus, TriangleAlert } from 'lucide-react'
import { Amount } from '@/components/Amount'
import { useCoherence } from '@/data/ledger'
import { accountOf } from '@/domain/accounts'
import { cn } from '@/lib/utils'
import { useSettings } from '@/store/settings'
import { openTransaction } from '@/store/transactionSheet'
import { ListRow, Section } from './parts'

function formatShortDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

export function CoherenceSection() {
  const { report, loading } = useCoherence()
  const accounts = useSettings((s) => s.accounts ?? [])

  if (loading || !report || report.accounts.length === 0) return null

  const { accounts: accountReports, orphans, bridge } = report

  return (
    <Section title="Cohérence">
      {accountReports.map((acc) => (
        <div key={acc.account} className="flex items-start gap-3 px-3 py-2.5 text-sm">
          <span className="mt-0.5 shrink-0">
            {acc.status === 'ok' ? (
              <CheckCircle2 className="size-4 text-gain" aria-hidden />
            ) : acc.status === 'mismatch' ? (
              <TriangleAlert className="size-4 text-loss" aria-hidden />
            ) : (
              <Minus className="size-4 text-muted-foreground" aria-hidden />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate">{acc.name}</p>
            {acc.status === 'ok' && acc.from && acc.to && (
              <p className="text-xs text-muted-foreground">
                {formatShortDate(acc.from)} → {formatShortDate(acc.to)}
              </p>
            )}
            {acc.status === 'unverified' && (
              <p className="text-xs text-muted-foreground">
                {acc.snapshotCount === 1 && acc.from ? `1 solde (${formatShortDate(acc.from)})` : 'Aucun solde'}
              </p>
            )}
            {acc.gaps.map((g) => (
              <p key={`${g.from}-${g.to}`} className="text-xs text-loss">
                {formatShortDate(g.from)} → {formatShortDate(g.to)} : <Amount cents={g.discrepancy} sign />
              </p>
            ))}
            {acc.importMismatches.length > 0 && (
              <p className="text-xs text-loss">
                Solde incohérent : {acc.importMismatches.map(formatShortDate).join(', ')}
              </p>
            )}
          </div>
          <span className="shrink-0 text-right text-xs">
            {acc.status === 'ok' ? (
              <span className="text-gain">Vérifié</span>
            ) : acc.status === 'mismatch' ? (
              acc.totalDiscrepancy !== 0 ? (
                <Amount cents={acc.totalDiscrepancy} sign className="text-sm text-loss" />
              ) : (
                <span className="text-loss">Écart</span>
              )
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </span>
        </div>
      ))}

      {orphans.length > 0 && (
        <div>
          <div className="flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground">
            <span>Virements internes sans miroir</span>
            <span className="num">{orphans.length}</span>
          </div>
          <div className="divide-y border-t">
            {orphans.map((o) => {
              const accName = accountOf(o.account, accounts).name
              const detail = `${accName} · ${formatShortDate(o.date)}${o.staleOtherAccount ? ' · relevé en retard' : ''}`
              return (
                <ListRow
                  key={o.txId}
                  label={o.label}
                  detail={detail}
                  trailing={
                    <Amount
                      cents={o.amount}
                      sign
                      className={cn('text-sm', o.staleOtherAccount ? 'text-muted-foreground' : 'text-loss')}
                    />
                  }
                  onClick={() => openTransaction(o.txId)}
                />
              )
            })}
          </div>
        </div>
      )}

      {bridge && (
        <div className="space-y-2 px-3 py-2.5">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="font-medium">Soldes ↔ Épargne réelle</span>
            <span className="text-muted-foreground">
              {formatShortDate(bridge.from)} → {formatShortDate(bridge.to)}
            </span>
          </div>
          <dl className="space-y-1 text-xs">
            <BridgeRow label="Variation des soldes" value={bridge.cashDelta} />
            {bridge.netInvestment !== 0 && (
              <BridgeRow label="Achats nets placements" value={bridge.netInvestment} />
            )}
            {bridge.cutoffDelta !== 0 && <BridgeRow label="Décalage de coupure" value={bridge.cutoffDelta} />}
            {bridge.smoothingDelta !== 0 && <BridgeRow label="Effet du lissage" value={bridge.smoothingDelta} />}
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted-foreground">Écart résiduel</dt>
              <dd>
                <Amount
                  cents={bridge.residual}
                  sign
                  className={cn(bridge.residual !== 0 ? 'text-loss' : 'text-gain')}
                />
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-t pt-1 font-medium">
              <dt>Épargne réelle</dt>
              <dd>
                <Amount cents={bridge.realSavings} sign />
              </dd>
            </div>
          </dl>
        </div>
      )}
    </Section>
  )
}

function BridgeRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>
        <Amount cents={value} sign />
      </dd>
    </div>
  )
}
