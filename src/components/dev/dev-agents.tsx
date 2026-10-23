'use client'

// ============================================================
// A37-3 - DEV DASHBOARD "AGENTS" TAB
// ============================================================
// Manage agent applications and monitor approved agents.
// - Approve / Decline (reason required) / Suspend / Reinstate
// - Set flat commission per school (NGN) + admin notes
// - View full profile: contact, bank details, documents, links
// - Monitor: schools referred, approved schools, estimated commission
// - Delete spam applications (referred schools keep their history)
// Backed by GET/PATCH/DELETE /api/dev/agents (DEV-AGENTS-A37)
// ============================================================

import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/components/ui/alert-dialog'
import {
  Search,
  CheckCircle2,
  XCircle,
  Ban,
  RotateCcw,
  Trash2,
  Users,
  Mail,
  Phone,
  MapPin,
  Wallet,
  Eye,
  Pencil,
  Loader2,
  School,
  Copy,
  UserCheck,
  Handshake,
  MessageSquare,
  Paperclip,
  Download,
  Send,
  FileText,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import { DevAgentCommissions } from '@/components/dev/dev-agent-commissions'

interface AgentRow {
  id: string
  fullName: string
  email: string
  phone: string
  whatsapp: string
  gender: string
  state: string
  lga: string
  address: string
  occupation: string
  bankName: string
  accountNumber: string
  accountName: string
  photoUrl: string
  idDocUrl: string
  referralCode: string
  status: string
  commissionPerSchool: number
  declineReason: string
  adminNotes: string
  approvedAt: string | null
  createdAt: string
  schoolsReferred: number
  approvedSchools: number
  estimatedCommission: number
  unreadMessages: number
}

// A37-9 - one message in a dev<->agent thread (file bytes never included;
// attachments download via /api/agent-messages/file?id=)
interface MsgRow {
  id: string
  sender: string
  body: string
  fileName: string
  fileType: string
  fileSize: number
  readByDev: boolean
  readByAgent: boolean
  createdAt: string
}

interface AgentStats {
  total: number
  pending: number
  approved: number
  declined: number
  suspended: number
  totalSchoolsReferred: number
  totalEstimatedCommission: number
}

type StatusFilter = 'all' | 'pending' | 'approved' | 'suspended' | 'declined'

const STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Pending', cls: 'border-amber-200 bg-amber-100 text-amber-700' },
  approved: { label: 'Approved', cls: 'border-emerald-200 bg-emerald-100 text-emerald-700' },
  suspended: { label: 'Suspended', cls: 'border-rose-200 bg-rose-100 text-rose-700' },
  declined: { label: 'Declined', cls: 'border-slate-200 bg-slate-100 text-slate-500' },
}

// A37-9 - short timestamp for chat bubbles
function msgTime(iso: string) {
  return new Date(iso).toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
}

const tabLabels: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'declined', label: 'Declined' },
]

const container = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.04 } },
}

const item = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0 },
}

const formatNGN = (amount: number) =>
  new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount)

const initials = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('') || '?'

const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'

export function DevAgents() {
  const [agents, setAgents] = useState<AgentRow[]>([])
  const [stats, setStats] = useState<AgentStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<StatusFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [busyId, setBusyId] = useState('')

  // Action dialogs
  const [actionDialog, setActionDialog] = useState<{
    open: boolean
    agent: AgentRow | null
    action: 'decline' | 'suspend'
  }>({ open: false, agent: null, action: 'decline' })
  const [actionReason, setActionReason] = useState('')
  const [editDialog, setEditDialog] = useState<{ open: boolean; agent: AgentRow | null }>({
    open: false,
    agent: null,
  })
  const [editCommission, setEditCommission] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [profileDialog, setProfileDialog] = useState<AgentRow | null>(null)
  const [deleteDialog, setDeleteDialog] = useState<AgentRow | null>(null)

  // A37-9 - dev <-> agent messages
  const [msgDialog, setMsgDialog] = useState<{ open: boolean; agent: AgentRow | null }>({
    open: false,
    agent: null,
  })
  const [msgList, setMsgList] = useState<MsgRow[]>([])
  const [msgLoading, setMsgLoading] = useState(false)
  const [msgText, setMsgText] = useState('')
  const [msgFile, setMsgFile] = useState<File | null>(null)
  const [msgSending, setMsgSending] = useState(false)
  const msgFileRef = useRef<HTMLInputElement>(null)

  // A37-3 FIX: true while ANY agent action (approve / decline / suspend /
  // save / delete) is in flight. The dialogs below sit OUTSIDE the table row
  // map, so they use this component-level flag. Rows compute their own
  // per-row "busy" (busyId.startsWith(a.id)) which shadows this name.
  const busy = busyId !== ''

  // A37-4 - 'commissions' shows the commission ledger view instead
  const [view, setView] = useState<'agents' | 'commissions'>('agents')

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/dev/agents')
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Failed to load agents')
      setAgents(json.data.agents)
      setStats(json.data.stats)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to load agents')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const act = async (
    id: string,
    action: string,
    extra: Record<string, unknown> = {},
    done?: () => void
  ) => {
    setBusyId(id + action)
    try {
      const res = await fetch('/api/dev/agents', {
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

  const removeAgent = async (id: string, done?: () => void) => {
    setBusyId(id + 'delete')
    try {
      const res = await fetch(`/api/dev/agents?id=${id}`, { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Delete failed')
      toast.success(json.message || 'Agent deleted')
      await load()
      done?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Delete failed')
    } finally {
      setBusyId('')
    }
  }

  // ---------- A37-9: messages with agents ----------
  const loadMessages = useCallback(async (agentId: string) => {
    setMsgLoading(true)
    try {
      const res = await fetch(`/api/dev/agent-messages?agentId=${encodeURIComponent(agentId)}`)
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Failed to load messages')
      setMsgList(json.data.messages || [])
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to load messages')
    } finally {
      setMsgLoading(false)
    }
  }, [])

  const openMessages = (a: AgentRow) => {
    setMsgDialog({ open: true, agent: a })
    setMsgText('')
    setMsgFile(null)
    loadMessages(a.id)
  }

  const closeMessages = () => {
    setMsgDialog({ open: false, agent: null })
    load() // refresh the unread badges on the agent rows
  }

  // poll while the thread is open so agent replies arrive without a manual refresh
  useEffect(() => {
    if (!msgDialog.open || !msgDialog.agent) return
    const agentId = msgDialog.agent.id
    const iv = setInterval(() => loadMessages(agentId), 20000)
    return () => clearInterval(iv)
  }, [msgDialog, loadMessages])

  const sendMsg = async () => {
    const a = msgDialog.agent
    if (!a) return
    if (!msgText.trim() && !msgFile) {
      toast.error('Type a message or attach a file first')
      return
    }
    setMsgSending(true)
    try {
      let file: { name: string; type: string; size: number; data: string } | undefined
      if (msgFile) {
        const okTypes = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
        if (!okTypes.includes(msgFile.type)) {
          toast.error('Only PDF, PNG, JPG or WEBP files are allowed')
          setMsgSending(false)
          return
        }
        if (msgFile.size > 5 * 1024 * 1024) {
          toast.error('File too large - max 5MB')
          setMsgSending(false)
          return
        }
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onloadend = () => resolve(String(reader.result || ''))
          reader.onerror = () => reject(new Error('Could not read the file'))
          reader.readAsDataURL(msgFile)
        })
        file = { name: msgFile.name, type: msgFile.type, size: msgFile.size, data }
      }
      const res = await fetch('/api/dev/agent-messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: a.id, body: msgText.trim(), file }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.message || 'Could not send the message')
      setMsgText('')
      setMsgFile(null)
      if (msgFileRef.current) msgFileRef.current.value = ''
      await loadMessages(a.id)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not send the message')
    } finally {
      setMsgSending(false)
    }
  }

  const openEdit = (a: AgentRow) => {
    setEditCommission(String(a.commissionPerSchool || ''))
    setEditNotes(a.adminNotes || '')
    setEditDialog({ open: true, agent: a })
  }

  const saveEdit = () => {
    const a = editDialog.agent
    if (!a) return
    const commission = Number(editCommission)
    if (!Number.isFinite(commission) || commission < 0) {
      toast.error('Enter a valid commission amount (0 or more)')
      return
    }
    act(a.id, 'update', { commissionPerSchool: commission, adminNotes: editNotes }, () =>
      setEditDialog({ open: false, agent: null })
    )
  }

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label} copied`)
    } catch {
      toast.error('Could not copy')
    }
  }

  const statusCounts: Record<string, number> = {
    all: agents.length,
    pending: agents.filter((a) => a.status === 'pending').length,
    approved: agents.filter((a) => a.status === 'approved').length,
    suspended: agents.filter((a) => a.status === 'suspended').length,
    declined: agents.filter((a) => a.status === 'declined').length,
  }

  const filtered = agents.filter((a) => {
    if (activeTab !== 'all' && a.status !== activeTab) return false
    const q = searchQuery.trim().toLowerCase()
    if (!q) return true
    return (
      a.fullName.toLowerCase().includes(q) ||
      a.email.toLowerCase().includes(q) ||
      a.phone.toLowerCase().includes(q) ||
      a.referralCode.toLowerCase().includes(q) ||
      a.state.toLowerCase().includes(q)
    )
  })

  // A37-4 - Commission ledger view
  if (view === 'commissions') {
    return <DevAgentCommissions onBack={() => setView('agents')} />
  }

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-6">
      {/* Header */}
      <motion.div variants={item}>
        <div className="flex items-center gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Agent Partners</h1>
            <p className="text-sm text-slate-500">
              Approve applications, monitor performance, and manage commissions
            </p>
          </div>
          <Badge variant="secondary" className="h-6 px-2.5 text-sm font-semibold">
            {agents.length}
          </Badge>
          <Button
            className="ml-auto bg-emerald-600 text-white hover:bg-emerald-700"
            onClick={() => setView('commissions')}
          >
            <Wallet className="mr-1 h-4 w-4" />
            Commission Ledger
          </Button>
        </div>
      </motion.div>

      {/* Stats */}
      <motion.div variants={item} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard icon={Handshake} label="Total Agents" value={stats ? String(stats.total) : '-'} tone="slate" />
        <StatCard icon={Loader2} label="Pending" value={stats ? String(stats.pending) : '-'} tone="amber" spin={!!stats && stats.pending > 0} />
        <StatCard icon={UserCheck} label="Approved" value={stats ? String(stats.approved) : '-'} tone="emerald" />
        <StatCard icon={School} label="Schools Referred" value={stats ? String(stats.totalSchoolsReferred) : '-'} tone="indigo" />
        <StatCard
          icon={Wallet}
          label="Est. Commission"
          value={stats ? formatNGN(stats.totalEstimatedCommission) : '-'}
          tone="emerald"
        />
      </motion.div>

      {/* Filters */}
      <motion.div variants={item} className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as StatusFilter)}
          className="w-full sm:w-auto"
        >
          <TabsList className="w-full sm:w-auto">
            {tabLabels.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value} className="text-xs">
                {tab.label}
                {statusCounts[tab.value] > 0 && (
                  <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-slate-200 px-1 text-[10px] font-medium text-slate-600">
                    {statusCounts[tab.value]}
                  </span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="relative flex-1 sm:max-w-xs sm:ml-auto">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder="Search name, code, phone, state..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 h-9"
          />
        </div>
      </motion.div>

      {/* Agents list */}
      <motion.div variants={item} className="space-y-3">
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-slate-50" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 p-10 text-center">
            <Users className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-3 text-sm font-medium text-slate-500">
              {searchQuery
                ? 'No agents match your search'
                : activeTab === 'pending'
                  ? 'No pending applications right now'
                  : 'No agents here yet'}
            </p>
            {activeTab === 'all' && !searchQuery && (
              <p className="mt-1 text-xs text-slate-400">
                Agent applications from /agent-register will appear here for review.
              </p>
            )}
          </div>
        ) : (
          filtered.map((a) => {
            const badge = STATUS_BADGES[a.status] || STATUS_BADGES.pending
            const busy = busyId.startsWith(a.id)
            return (
              <div
                key={a.id}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition-shadow hover:shadow-md"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
                  {/* Identity */}
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    {a.photoUrl ? (
                      <img
                        src={a.photoUrl}
                        alt={a.fullName}
                        className="h-12 w-12 shrink-0 rounded-lg object-cover ring-1 ring-slate-200"
                      />
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-emerald-600/10 text-sm font-bold text-emerald-700">
                        {initials(a.fullName)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-slate-900">{a.fullName}</p>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                          {a.referralCode}
                        </span>
                        <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-semibold', badge.cls)}>
                          {badge.label}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <Mail className="h-3 w-3" />
                          {a.email}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Phone className="h-3 w-3" />
                          {a.phone}
                        </span>
                        {a.state && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            {a.state}
                          </span>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                        <span className="font-medium text-slate-600">
                          Schools referred: <span className="font-bold text-slate-900">{a.schoolsReferred}</span>
                        </span>
                        <span className="font-medium text-slate-600">
                          Active schools: <span className="font-bold text-emerald-700">{a.approvedSchools}</span>
                        </span>
                        <span className="font-medium text-slate-600">
                          Commission/school: <span className="font-bold text-slate-900">{formatNGN(a.commissionPerSchool)}</span>
                        </span>
                        <span className="font-medium text-slate-600">
                          Estimated: <span className="font-bold text-emerald-700">{formatNGN(a.estimatedCommission)}</span>
                        </span>
                        <span className="text-slate-400">Joined {formatDate(a.createdAt)}</span>
                      </div>
                      {a.status === 'declined' && a.declineReason && (
                        <p className="mt-1.5 text-xs text-rose-600">Reason: {a.declineReason}</p>
                      )}
                      {a.status === 'suspended' && a.declineReason && (
                        <p className="mt-1.5 text-xs text-rose-600">Suspended: {a.declineReason}</p>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => setProfileDialog(a)}
                    >
                      <Eye className="mr-1 h-3.5 w-3.5" />
                      Details
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="relative h-8 text-xs"
                      onClick={() => openMessages(a)}
                    >
                      <MessageSquare className="mr-1 h-3.5 w-3.5" />
                      Messages
                      {a.unreadMessages > 0 && (
                        <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-rose-600 px-1 text-[9px] font-bold text-white">
                          {a.unreadMessages}
                        </span>
                      )}
                    </Button>
                    {a.status === 'pending' && (
                      <>
                        <Button
                          size="sm"
                          className="h-8 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                          disabled={busy}
                          onClick={() => act(a.id, 'approve')}
                        >
                          {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="mr-1 h-3.5 w-3.5" />}
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 border-rose-200 text-xs text-rose-600 hover:bg-rose-50"
                          disabled={busy}
                          onClick={() => {
                            setActionReason('')
                            setActionDialog({ open: true, agent: a, action: 'decline' })
                          }}
                        >
                          <XCircle className="mr-1 h-3.5 w-3.5" />
                          Decline
                        </Button>
                      </>
                    )}
                    {a.status === 'approved' && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                          disabled={busy}
                          onClick={() => openEdit(a)}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 border-amber-200 text-xs text-amber-600 hover:bg-amber-50"
                          disabled={busy}
                          onClick={() => {
                            setActionReason('')
                            setActionDialog({ open: true, agent: a, action: 'suspend' })
                          }}
                        >
                          <Ban className="mr-1 h-3.5 w-3.5" />
                          Suspend
                        </Button>
                      </>
                    )}
                    {a.status === 'suspended' && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 border-emerald-200 text-xs text-emerald-700 hover:bg-emerald-50"
                          disabled={busy}
                          onClick={() => act(a.id, 'reinstate')}
                        >
                          <RotateCcw className="mr-1 h-3.5 w-3.5" />
                          Reinstate
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                          disabled={busy}
                          onClick={() => openEdit(a)}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" />
                          Edit
                        </Button>
                      </>
                    )}
                    {a.status === 'declined' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 border-emerald-200 text-xs text-emerald-700 hover:bg-emerald-50"
                        disabled={busy}
                        onClick={() => act(a.id, 'approve')}
                      >
                        <RotateCcw className="mr-1 h-3.5 w-3.5" />
                        Approve
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-rose-500 hover:bg-rose-50 hover:text-rose-600"
                      disabled={busy}
                      onClick={() => setDeleteDialog(a)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            )
          })
        )}
      </motion.div>

      {/* Decline / Suspend dialog */}
      <Dialog
        open={actionDialog.open}
        onOpenChange={(open) => setActionDialog((s) => ({ ...s, open }))}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {actionDialog.action === 'decline' ? 'Decline application' : 'Suspend agent'}
            </DialogTitle>
            <DialogDescription>
              {actionDialog.action === 'decline'
                ? `${actionDialog.agent?.fullName || ''} will NOT appear in the school registration dropdown or on the verify page. They can re-apply later.`
                : `${actionDialog.agent?.fullName || ''} will be removed from the school registration dropdown immediately and the verify page will show them as revoked.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="agent-action-reason">
              Reason <span className="text-red-500">*</span>
            </Label>
            <Textarea
              id="agent-action-reason"
              placeholder={
                actionDialog.action === 'decline'
                  ? 'e.g. Bank details could not be verified'
                  : 'e.g. Misrepresenting the platform to schools'
              }
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setActionDialog({ open: false, agent: null, action: 'decline' })}>
              Cancel
            </Button>
            <Button
              className={cn(
                'text-white',
                actionDialog.action === 'decline' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'
              )}
              disabled={busy || !actionReason.trim()}
              onClick={() => {
                const a = actionDialog.agent
                if (!a) return
                act(a.id, actionDialog.action, { reason: actionReason.trim() }, () =>
                  setActionDialog({ open: false, agent: null, action: 'decline' })
                )
              }}
            >
              {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              {actionDialog.action === 'decline' ? 'Decline Agent' : 'Suspend Agent'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit commission + notes dialog */}
      <Dialog open={editDialog.open} onOpenChange={(open) => setEditDialog((s) => ({ ...s, open }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit agent settings</DialogTitle>
            <DialogDescription>
              {editDialog.agent?.fullName} - {editDialog.agent?.referralCode}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="agent-commission">
                Commission per school (NGN) <span className="text-red-500">*</span>
              </Label>
              <Input
                id="agent-commission"
                type="number"
                min="0"
                placeholder="e.g. 5000"
                value={editCommission}
                onChange={(e) => setEditCommission(e.target.value)}
              />
              <p className="text-xs text-slate-400">
                Flat amount paid to this agent for every approved school that registered through
                them.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="agent-notes">Admin notes (private)</Label>
              <Textarea
                id="agent-notes"
                placeholder="Internal notes about this agent..."
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditDialog({ open: false, agent: null })}>
              Cancel
            </Button>
            <Button className="bg-emerald-600 text-white hover:bg-emerald-700" disabled={busy} onClick={saveEdit}>
              {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Profile dialog */}
      <Dialog open={!!profileDialog} onOpenChange={(open) => !open && setProfileDialog(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          {profileDialog && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  Agent Details
                  <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-semibold', (STATUS_BADGES[profileDialog.status] || STATUS_BADGES.pending).cls)}>
                    {(STATUS_BADGES[profileDialog.status] || STATUS_BADGES.pending).label}
                  </span>
                </DialogTitle>
                <DialogDescription>
                  {profileDialog.fullName} - {profileDialog.referralCode}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-5">
                {/* Identity row */}
                <div className="flex items-center gap-3">
                  {profileDialog.photoUrl ? (
                    <img
                      src={profileDialog.photoUrl}
                      alt={profileDialog.fullName}
                      className="h-16 w-16 rounded-xl object-cover ring-1 ring-slate-200"
                    />
                  ) : (
                    <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-emerald-600/10 text-lg font-bold text-emerald-700">
                      {initials(profileDialog.fullName)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900">{profileDialog.fullName}</p>
                    <p className="text-xs text-slate-500">
                      {[profileDialog.gender, profileDialog.occupation].filter(Boolean).join(' - ') || 'Agent'}
                    </p>
                    <p className="mt-1 font-mono text-xs font-semibold text-slate-600">
                      {profileDialog.referralCode}
                    </p>
                  </div>
                </div>

                <ProfileSection title="Contact">
                  <ProfileRow label="Email" value={profileDialog.email} />
                  <ProfileRow label="Phone" value={profileDialog.phone} />
                  <ProfileRow label="WhatsApp" value={profileDialog.whatsapp || '-'} />
                  <ProfileRow
                    label="Location"
                    value={[profileDialog.lga, profileDialog.state].filter(Boolean).join(', ') || '-'}
                  />
                  <ProfileRow label="Address" value={profileDialog.address || '-'} />
                </ProfileSection>

                <ProfileSection title="Bank / Payout Details">
                  <ProfileRow label="Bank" value={profileDialog.bankName || '-'} />
                  <ProfileRow label="Account Number" value={profileDialog.accountNumber || '-'} mono />
                  <ProfileRow label="Account Name" value={profileDialog.accountName || '-'} />
                </ProfileSection>

                <ProfileSection title="Documents">
                  <div className="flex flex-wrap gap-3">
                    {profileDialog.photoUrl && (
                      <a href={profileDialog.photoUrl} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-emerald-700 hover:underline">
                        View passport photo
                      </a>
                    )}
                    {profileDialog.idDocUrl && (
                      <a href={profileDialog.idDocUrl} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-emerald-700 hover:underline">
                        View ID document
                      </a>
                    )}
                    {!profileDialog.photoUrl && !profileDialog.idDocUrl && (
                      <p className="text-xs text-slate-400">No documents uploaded</p>
                    )}
                  </div>
                </ProfileSection>

                <ProfileSection title="Monitoring">
                  <ProfileRow label="Schools referred" value={String(profileDialog.schoolsReferred)} />
                  <ProfileRow label="Active (approved) schools" value={String(profileDialog.approvedSchools)} />
                  <ProfileRow label="Commission per school" value={formatNGN(profileDialog.commissionPerSchool)} />
                  <ProfileRow label="Estimated commission" value={formatNGN(profileDialog.estimatedCommission)} />
                  <ProfileRow label="Applied on" value={formatDate(profileDialog.createdAt)} />
                  <ProfileRow label="Approved on" value={formatDate(profileDialog.approvedAt)} />
                </ProfileSection>

                <ProfileSection title="Share links">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Registration link</p>
                        <p className="truncate font-mono text-[11px] text-slate-600">/app?ref={profileDialog.referralCode}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(`${window.location.origin}/app?ref=${profileDialog.referralCode}`, 'Registration link')
                        }
                        className="shrink-0 rounded-md p-1.5 text-slate-500 hover:bg-slate-200"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Verify link</p>
                        <p className="truncate font-mono text-[11px] text-slate-600">/verify-agent?code={profileDialog.referralCode}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(`${window.location.origin}/verify-agent?code=${profileDialog.referralCode}`, 'Verify link')
                        }
                        className="shrink-0 rounded-md p-1.5 text-slate-500 hover:bg-slate-200"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </ProfileSection>

                {(profileDialog.adminNotes || profileDialog.declineReason) && (
                  <ProfileSection title="Notes">
                    {profileDialog.adminNotes && (
                      <p className="text-xs leading-5 text-slate-600">{profileDialog.adminNotes}</p>
                    )}
                    {profileDialog.declineReason && (
                      <p className="text-xs leading-5 text-rose-600">Reason on record: {profileDialog.declineReason}</p>
                    )}
                  </ProfileSection>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* A37-9 - Messages thread with this agent */}
      <Dialog open={msgDialog.open} onOpenChange={(open) => !open && closeMessages()}>
        <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-xl">
          {msgDialog.agent && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-emerald-600" />
                  Messages
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                    {msgDialog.agent.referralCode}
                  </span>
                </DialogTitle>
                <DialogDescription>
                  Chat with {msgDialog.agent.fullName}. They see your messages in their agent portal.
                </DialogDescription>
              </DialogHeader>

              {/* thread */}
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                {msgList.length === 0 && !msgLoading && (
                  <p className="py-8 text-center text-xs text-slate-400">
                    No messages yet. Say hello or attach a PDF for {msgDialog.agent.fullName.split(' ')[0]}.
                  </p>
                )}
                {msgList.map((m) => {
                  const mine = m.sender === 'dev'
                  return (
                    <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
                      <div
                        className={cn(
                          'max-w-[85%] rounded-xl px-3 py-2 text-sm shadow-sm',
                          mine ? 'bg-emerald-600 text-white' : 'border border-slate-200 bg-white text-slate-800'
                        )}
                      >
                        {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                        {m.fileName && (
                          <a
                            href={`/api/agent-messages/file?id=${m.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={cn(
                              'mt-1 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium underline-offset-2 hover:underline',
                              mine ? 'bg-emerald-700/60 text-white' : 'bg-slate-100 text-emerald-700'
                            )}
                          >
                            <FileText className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{m.fileName}</span>
                            <Download className="h-3.5 w-3.5 shrink-0" />
                          </a>
                        )}
                        <p className={cn('mt-1 text-[10px]', mine ? 'text-emerald-100/90' : 'text-slate-400')}>
                          {msgTime(m.createdAt)}
                          {mine && (m.readByAgent ? ' - Seen' : ' - Sent')}
                        </p>
                      </div>
                    </div>
                  )
                })}
                {msgLoading && (
                  <div className="flex justify-center py-2">
                    <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                  </div>
                )}
              </div>

              {/* composer */}
              <div className="mt-3 space-y-2">
                {msgFile && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                    <span className="flex min-w-0 items-center gap-1.5 text-slate-600">
                      <Paperclip className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{msgFile.name}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setMsgFile(null)
                        if (msgFileRef.current) msgFileRef.current.value = ''
                      }}
                      className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <input
                    ref={msgFileRef}
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null
                      if (f && f.size > 5 * 1024 * 1024) {
                        toast.error('File too large - max 5MB')
                        return
                      }
                      setMsgFile(f)
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 shrink-0"
                    onClick={() => msgFileRef.current?.click()}
                  >
                    <Paperclip className="h-4 w-4" />
                  </Button>
                  <Textarea
                    value={msgText}
                    onChange={(e) => setMsgText(e.target.value)}
                    placeholder="Type a message..."
                    rows={2}
                    className="min-h-[38px] flex-1 resize-none text-sm"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        sendMsg()
                      }
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    className="h-9 shrink-0 bg-emerald-600 text-white hover:bg-emerald-700"
                    disabled={msgSending || (!msgText.trim() && !msgFile)}
                    onClick={sendMsg}
                  >
                    {msgSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </Button>
                </div>
                <p className="text-[10px] text-slate-400">
                  PDF, PNG, JPG or WEBP up to 5MB. Press Enter to send, Shift+Enter for a new line.
                </p>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteDialog} onOpenChange={(open) => !open && setDeleteDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete agent application?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteDialog?.fullName} ({deleteDialog?.referralCode}) will be removed permanently.
              Schools already referred keep their referral history. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-600 text-white hover:bg-rose-700"
              disabled={busy}
              onClick={(e) => {
                e.preventDefault()
                if (deleteDialog) removeAgent(deleteDialog.id, () => setDeleteDialog(null))
              }}
            >
              {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1 h-4 w-4" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.div>
  )
}

// ============================================================
// Small shared pieces
// ============================================================

function StatCard({
  icon: Icon,
  label,
  value,
  tone,
  spin,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  tone: 'slate' | 'amber' | 'emerald' | 'indigo'
  spin?: boolean
}) {
  const toneCls: Record<string, string> = {
    slate: 'bg-slate-100 text-slate-600',
    amber: 'bg-amber-100 text-amber-600',
    emerald: 'bg-emerald-100 text-emerald-600',
    indigo: 'bg-indigo-100 text-indigo-600',
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-3">
        <div className={cn('flex h-9 w-9 items-center justify-center rounded-lg', toneCls[tone])}>
          <Icon className={cn('h-4 w-4', spin && 'animate-spin')} />
        </div>
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</p>
          <p className="truncate text-sm font-bold text-slate-900">{value}</p>
        </div>
      </div>
    </div>
  )
}

function ProfileSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 p-4">
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</p>
      <div className="space-y-2">{children}</div>
    </div>
  )
}

function ProfileRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="shrink-0 text-xs text-slate-400">{label}</span>
      <span className={cn('break-all text-right text-xs font-medium text-slate-700', mono && 'font-mono')}>
        {value}
      </span>
    </div>
  )
}