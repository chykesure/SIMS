'use client'

// ============================================================
// A37-4 - DEV DASHBOARD "COMMISSION LEDGER" VIEW
// ============================================================
// Opened from the Agents tab ("Commission Ledger" button).
// - Payout stats: pending total, paid total, paid this month
// - Ledger table: agent, school, amount, status, date, note
// - Mark paid (bank details shown for payout) / undo
// - "Sync ledger" back-fills rows for schools approved before
//   this feature existed (idempotent - safe to repeat)
// Backed by GET/PATCH/POST /api/dev/agent-commissions
// (DEV-AGENT-COMMISSIONS-A37)
// ============================================================

import React, { useState, useEffect, useCallback } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  ArrowLeft,
  Wallet,
  CheckCircle2,
  RotateCcw,
  Loader2,
  Search,
  School,
  Activity,
  XCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

interface CommissionRow {
  id: string
  agentId: string
  tenantId: string
  schoolName: string
  amount: number
  status: string
  paidAt: string | null
  note: string
  createdAt: string
  agent: {
    fullName: string
    referralCode: string
    bankName: string
    accountNumber: string
    accountName: string
    status: string
  }
}

interface CommissionStats {
  pendingCount: number
  pendingTotal: number
  paidCount: number
  paidTotal: number
  paidThisMonth: number
  total: number
}

type LedgerFilter = 'all' | 'pending' | 'paid'

const formatNGN = (n: number) =>
  'NGN ' + Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 0 })

const formatDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })
    : '-'

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  tone,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  sub?: string
  tone: 'amber' | 'emerald' | 'slate' | 'indigo'
}) {
  const tones: Record<string, string> = {
    amber: 'bg-amber-50 text-amber-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    slate: 'bg-slate-100 text-slate-600',
    indigo: 'bg-indigo-50 text-indigo-600',
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <span className={cn('inline-flex h-8 w-8 items-center justify-center rounded-lg', tones[tone])}>
          <Icon className="h-4 w-4" />
        </span>
        <p className="text-xs font-medium text-slate-500">{label}</p>
      </div>
      <p className="mt-2 text-lg font-bold tracking-tight text-slate-900">{value}</p>
      {sub ? <p className="text-xs text-slate-400">{sub}</p> : null}
    </div>
  )
}

export function DevAgentCommissions({ onBack }: { onBack: () => void }) {
  const [rows, setRows] = useState<CommissionRow[]>([])
  const [stats, setStats] = useState<CommissionStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<LedgerFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [busyId, setBusyId] = useState('')
  const [payDialog, setPayDialog] = useState<CommissionRow | null>(null)
  const [payNote, setPayNote] = useState('')
  const [syncing, setSyncing] = useState(false)

  const busy = busyId !== ''

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/dev/agent-commissions')
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Failed to load ledger')
      setRows(json.data.commissions)
      setStats(json.data.stats)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to load ledger')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const patch = async (
    id: string,
    action: 'mark_paid' | 'mark_pending',
    extra: Record<string, unknown> = {},
    done?: () => void
  ) => {
    setBusyId(id + action)
    try {
      const res = await fetch('/api/dev/agent-commissions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, ...extra }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Action failed')
      toast.success(json.message || 'Done')
      await load()
      done?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Action failed')
    } finally {
      setBusyId('')
    }
  }

  const syncLedger = async () => {
    setSyncing(true)
    try {
      const res = await fetch('/api/dev/agent-commissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync' }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Sync failed')
      toast.success(json.message || 'Ledger synced')
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Sync failed')
    } finally {
      setSyncing(false)
    }
  }

  const q = searchQuery.trim().toLowerCase()
  const filtered = rows.filter((r) => {
    if (filter === 'pending' && r.status !== 'pending') return false
    if (filter === 'paid' && r.status !== 'paid') return false
    if (!q) return true
    return (
      r.agent.fullName.toLowerCase().includes(q) ||
      r.agent.referralCode.toLowerCase().includes(q) ||
      r.schoolName.toLowerCase().includes(q)
    )
  })

  const pendingCount = rows.filter((r) => r.status === 'pending').length
  const paidCount = rows.filter((r) => r.status === 'paid').length

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="icon" onClick={onBack} aria-label="Back to agents">
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Commission Ledger</h1>
            <p className="text-sm text-slate-500">
              Every approved school an agent referred - mark rows paid after you transfer the money
            </p>
          </div>
        </div>
        <Button
          className="ml-auto bg-emerald-600 text-white hover:bg-emerald-700"
          disabled={syncing}
          onClick={syncLedger}
        >
          {syncing ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Activity className="mr-1 h-4 w-4" />}
          Sync Ledger
        </Button>
      </div>

      {/* Stats */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={Wallet}
          label="Pending Payout"
          value={stats ? formatNGN(stats.pendingTotal) : '-'}
          sub={stats ? `${stats.pendingCount} row(s) to pay` : undefined}
          tone="amber"
        />
        <StatCard
          icon={CheckCircle2}
          label="Paid Out (All Time)"
          value={stats ? formatNGN(stats.paidTotal) : '-'}
          sub={stats ? `${stats.paidCount} row(s) settled` : undefined}
          tone="emerald"
        />
        <StatCard
          icon={Activity}
          label="Paid This Month"
          value={stats ? formatNGN(stats.paidThisMonth) : '-'}
          tone="indigo"
        />
        <StatCard
          icon={School}
          label="Ledger Rows"
          value={stats ? String(stats.total) : '-'}
          sub="One per approved referred school"
          tone="slate"
        />
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex w-full gap-1 rounded-lg bg-slate-100 p-1 sm:w-auto">
          {(
            [
              { value: 'all', label: `All (${rows.length})` },
              { value: 'pending', label: `Pending (${pendingCount})` },
              { value: 'paid', label: `Paid (${paidCount})` },
            ] as { value: LedgerFilter; label: string }[]
          ).map((f) => (
            <button
              key={f.value}
              onClick={() => setFilter(f.value)}
              className={cn(
                'flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors sm:flex-none',
                filter === f.value
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="relative flex-1 sm:max-w-xs sm:ml-auto">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder="Search agent, code or school..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>

      {/* Ledger table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading ledger...
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <School className="h-10 w-10 text-slate-300" />
            <p className="font-medium text-slate-700">No commission rows here yet</p>
            <p className="max-w-md text-sm text-slate-500">
              A row appears automatically when you approve a school that registered through an
              agent. Already approved referred schools? Click <b>Sync Ledger</b> above.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3 font-medium">Agent</th>
                  <th className="px-4 py-3 font-medium">School</th>
                  <th className="px-4 py-3 font-medium">Amount</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{r.agent.fullName}</p>
                      <p className="text-xs text-slate-500">{r.agent.referralCode}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-slate-800">{r.schoolName}</p>
                      {r.note ? <p className="text-xs text-slate-400">Note: {r.note}</p> : null}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{formatNGN(r.amount)}</td>
                    <td className="px-4 py-3">
                      {r.status === 'paid' ? (
                        <Badge className="bg-emerald-50 text-emerald-700 hover:bg-emerald-50">Paid</Badge>
                      ) : (
                        <Badge className="bg-amber-50 text-amber-700 hover:bg-amber-50">Pending</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {r.status === 'paid' ? formatDate(r.paidAt) : formatDate(r.createdAt)}
                      {r.status === 'paid' ? <span className="block text-xs">paid date</span> : <span className="block text-xs">registered</span>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        {r.status === 'pending' ? (
                          <Button
                            size="sm"
                            className="bg-emerald-600 text-white hover:bg-emerald-700"
                            disabled={busy}
                            onClick={() => {
                              setPayNote('')
                              setPayDialog(r)
                            }}
                          >
                            {busyId === r.id + 'mark_paid' ? (
                              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                            )}
                            Mark Paid
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => patch(r.id, 'mark_pending')}
                          >
                            {busyId === r.id + 'mark_pending' ? (
                              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="mr-1 h-3.5 w-3.5" />
                            )}
                            Undo
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Mark paid dialog */}
      <Dialog
        open={!!payDialog}
        onOpenChange={(open) => {
          if (!open) setPayDialog(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Mark commission as paid</DialogTitle>
            <DialogDescription>
              {payDialog
                ? `${payDialog.agent.fullName} - ${payDialog.schoolName} - ${formatNGN(payDialog.amount)}`
                : ''}
            </DialogDescription>
          </DialogHeader>

          {payDialog ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm">
                <p className="font-medium text-emerald-800">Pay to this bank account</p>
                <p className="mt-1 text-emerald-900">
                  <b>Bank:</b> {payDialog.agent.bankName || '-'}
                </p>
                <p className="text-emerald-900">
                  <b>Account number:</b> {payDialog.agent.accountNumber || '-'}
                </p>
                <p className="text-emerald-900">
                  <b>Account name:</b> {payDialog.agent.accountName || '-'}
                </p>
                <p className="mt-1 text-sm font-semibold text-emerald-800">
                  Amount: {formatNGN(payDialog.amount)}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="commission-note">Transfer reference (optional)</Label>
                <Input
                  id="commission-note"
                  placeholder="e.g. TRF-9021 via GTBank app"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                />
              </div>
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => setPayDialog(null)}>
              Cancel
            </Button>
            <Button
              className="bg-emerald-600 text-white hover:bg-emerald-700"
              disabled={busy || !payDialog}
              onClick={() => {
                if (!payDialog) return
                patch(payDialog.id, 'mark_paid', { note: payNote.trim() }, () => setPayDialog(null))
              }}
            >
              {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}
              Confirm Paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Friendly empty hint when the table is fine but search matched nothing */}
      {!loading && rows.length > 0 && filtered.length === 0 ? (
        <div className="flex items-center justify-center gap-2 text-sm text-slate-400">
          <XCircle className="h-4 w-4" /> No rows match your filter or search
        </div>
      ) : null}
    </div>
  )
}