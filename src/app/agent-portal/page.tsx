'use client'

// ============================================================
// A37-4b - AGENT PORTAL  (/agent-portal)
// ============================================================
// Public page where agents sign in and track their own work.
// - Sign In (email + password) for agents who already set up access
// - Set Up Access (email + referral code + new password) - one-time
//   claim for agents who applied before the portal existed
// - Dashboard: referral links with copy/WhatsApp share, schools
//   referred, commission balance (pending vs paid), ID card with a
//   QR code that scans straight to the public verify page
// Backed by /api/agents/portal (AGENT-PORTAL-API-A37)
// ============================================================

import React, { useState, useEffect, useCallback, useRef } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { toast } from 'sonner'
import {
    BadgeCheck,
    ShieldCheck,
    ShieldX,
    Copy,
    CheckCircle2,
    Loader2,
    Mail,
    Lock,
    MapPin,
    Users,
    Wallet,
    School,
    AlertTriangle,
    LogOut,
    UserCheck,
    MessageSquare,
    Paperclip,
    Download,
    Send,
    RotateCcw,
    X,
} from 'lucide-react'
import { cn } from '@/lib/utils'

// ---------- types ----------

interface PortalAgent {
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
    photoUrl: string
    idDocUrl: string
    referralCode: string
    status: string
    declineReason: string
    approvedAt: string | null
    createdAt: string
}

interface PortalData {
    agent: PortalAgent
    stats: {
        schoolsReferred: number
        approvedSchools: number
        pendingCommission: number
        paidCommission: number
    }
    schools: { id: string; name: string; status: string; createdAt: string }[]
    commissions: {
        id: string
        schoolName: string
        amount: number
        status: string
        paidAt: string | null
        note: string
        createdAt: string
    }[]
}

// A37-9 - one message in the agent's thread with the Chyksys team
interface PortalMsg {
    id: string
    sender: string
    body: string
    fileName: string
    fileType: string
    fileSize: number
    createdAt: string
}

const TOKEN_KEY = 'chyksys_agent_token'

// A37-9 - short timestamp for chat bubbles
function msgTime(iso: string) {
    return new Date(iso).toLocaleString('en-NG', {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
    })
}

const STATUS_LABELS: Record<string, string> = {
    approved: 'Verified Agent',
    pending: 'Application Under Review',
    suspended: 'Status Revoked',
    declined: 'Application Declined',
}

const formatNGN = (n: number) =>
    'NGN ' + Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 0 })

const formatDate = (iso: string | null) =>
    iso
        ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })
        : '-'

// ---------- small shared pieces ----------

function LogoMark({ light }: { light?: boolean }) {
    return (
        <span className="flex items-center gap-2">
            <span
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#C0522B] font-bold text-white"
                style={{ fontFamily: 'Georgia, serif' }}
            >
                C
            </span>
            <span
                className={cn('text-lg font-bold tracking-tight', light ? 'text-white' : 'text-[#1B2A4A]')}
                style={{ fontFamily: 'Georgia, serif' }}
            >
                SchoolDesk
            </span>
        </span>
    )
}

function MiniStat({
    icon: Icon,
    label,
    value,
    tone,
}: {
    icon: React.ComponentType<{ className?: string }>
    label: string
    value: string
    tone: 'navy' | 'amber' | 'emerald' | 'orange'
}) {
    const tones: Record<string, string> = {
        navy: 'bg-[#1B2A4A]/10 text-[#1B2A4A]',
        amber: 'bg-amber-100 text-amber-700',
        emerald: 'bg-emerald-100 text-emerald-700',
        orange: 'bg-orange-100 text-[#C0522B]',
    }
    return (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2">
                <span className={cn('inline-flex h-8 w-8 items-center justify-center rounded-lg', tones[tone])}>
                    <Icon className="h-4 w-4" />
                </span>
                <p className="text-xs font-medium text-slate-500">{label}</p>
            </div>
            <p className="mt-2 text-xl font-bold tracking-tight text-[#1B2A4A]">{value}</p>
        </div>
    )
}

function StatusBadge({ status }: { status: string }) {
    const map: Record<string, string> = {
        approved: 'bg-emerald-100 text-emerald-700 border border-emerald-200',
        pending: 'bg-amber-100 text-amber-700 border border-amber-200',
        suspended: 'bg-red-100 text-red-700 border border-red-200',
        declined: 'bg-red-100 text-red-700 border border-red-200',
    }
    return (
        <span
            className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold',
                map[status] || 'bg-slate-100 text-slate-600 border border-slate-200'
            )}
        >
            {status === 'approved' ? <BadgeCheck className="h-3.5 w-3.5" /> : null}
            {STATUS_LABELS[status] || status}
        </span>
    )
}

// ---------- page ----------

export default function AgentPortalPage() {
    const [phase, setPhase] = useState<'loading' | 'auth' | 'portal'>('loading')
    const [token, setToken] = useState('')
    const [data, setData] = useState<PortalData | null>(null)
    const [origin, setOrigin] = useState('')

    // auth form state
    const [authMode, setAuthMode] = useState<'login' | 'claim'>('login')
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [referralCode, setReferralCode] = useState('')
    const [confirmPassword, setConfirmPassword] = useState('')
    const [authError, setAuthError] = useState('')
    const [busy, setBusy] = useState(false)

    // A37-9 - messages with the Chyksys team
    const [msgs, setMsgs] = useState<PortalMsg[]>([])
    const [msgUnread, setMsgUnread] = useState(0)
    const [msgLoading, setMsgLoading] = useState(false)
    const [msgText, setMsgText] = useState('')
    const [msgFile, setMsgFile] = useState<File | null>(null)
    const [msgSending, setMsgSending] = useState(false)
    const msgFileRef = useRef<HTMLInputElement>(null)

    useEffect(() => {
        setOrigin(window.location.origin)
    }, [])

    const fetchSession = useCallback(async (t: string) => {
        const res = await fetch(`/api/agents/portal?token=${encodeURIComponent(t)}`)
        const json = await res.json()
        if (!res.ok || !json.success) throw new Error(json.message || 'Session expired')
        return json.data as PortalData
    }, [])

    // A37-9 - load the message thread with the Chyksys team
    const loadMessages = useCallback(async (t: string) => {
        setMsgLoading(true)
        try {
            const res = await fetch(`/api/agents/portal/messages?token=${encodeURIComponent(t)}`)
            const json = await res.json()
            if (res.ok && json.success) {
                setMsgs(json.data.messages || [])
                setMsgUnread(json.data.unreadBefore || 0)
            }
        } catch {
            // silent - the messages section just keeps what it had
        } finally {
            setMsgLoading(false)
        }
    }, [])

    useEffect(() => {
        const t = localStorage.getItem(TOKEN_KEY) || ''
        if (!t) {
            setPhase('auth')
            return
        }
        fetchSession(t)
            .then((d) => {
                setToken(t)
                setData(d)
                setPhase('portal')
                loadMessages(t)
            })
            .catch(() => {
                localStorage.removeItem(TOKEN_KEY)
                setPhase('auth')
            })
    }, [fetchSession, loadMessages])

    const submitAuth = async () => {
        setAuthError('')
        const mail = email.trim()
        if (!mail || !password) {
            setAuthError('Enter your email and password.')
            return
        }
        if (authMode === 'claim') {
            if (!referralCode.trim()) {
                setAuthError('Enter the referral code you received when you applied.')
                return
            }
            if (password.length < 6) {
                setAuthError('Password must be at least 6 characters.')
                return
            }
            if (password !== confirmPassword) {
                setAuthError('Passwords do not match.')
                return
            }
        }

        setBusy(true)
        try {
            const payload =
                authMode === 'login'
                    ? { action: 'login', email: mail, password }
                    : { action: 'claim', email: mail, referralCode: referralCode.trim(), password }
            const res = await fetch('/api/agents/portal', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            })
            const json = await res.json()
            if (!res.ok || !json.success) throw new Error(json.message || 'Sign in failed')
            localStorage.setItem(TOKEN_KEY, json.data.token)
            const d = await fetchSession(json.data.token)
            setToken(json.data.token)
            setData(d)
            setPhase('portal')
            loadMessages(json.data.token)
            toast.success(json.message || 'Welcome!')
        } catch (error) {
            setAuthError(error instanceof Error ? error.message : 'Sign in failed')
        } finally {
            setBusy(false)
        }
    }

    const logout = async () => {
        try {
            await fetch('/api/agents/portal', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'logout', token }),
            })
        } catch {
            // ignore network issues on logout
        }
        localStorage.removeItem(TOKEN_KEY)
        setToken('')
        setData(null)
        setPhase('auth')
    }

    const copy = (text: string, label: string) => {
        navigator.clipboard
            .writeText(text)
            .then(() => toast.success(`${label} copied`))
            .catch(() => toast.error('Could not copy - long-press to copy manually'))
    }

    // A37-9 - refresh the thread every 30s while signed in
    useEffect(() => {
        if (phase !== 'portal' || !token) return
        const iv = setInterval(() => {
            loadMessages(token)
        }, 30000)
        return () => clearInterval(iv)
    }, [phase, token, loadMessages])

    const sendMsg = async () => {
        if (!token) return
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
            const res = await fetch('/api/agents/portal/messages', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token, body: msgText.trim(), file }),
            })
            const json = await res.json()
            if (!res.ok || !json.success) throw new Error(json.message || 'Could not send your message')
            setMsgText('')
            setMsgFile(null)
            if (msgFileRef.current) msgFileRef.current.value = ''
            await loadMessages(token)
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not send your message')
        } finally {
            setMsgSending(false)
        }
    }

    // ---------- AUTH VIEW ----------

    if (phase !== 'portal') {
        return (
            <div className="min-h-screen bg-[#FDF6F0]">
                {/* mini header */}
                <header className="border-b border-[#1B2A4A]/10 bg-white/80 backdrop-blur">
                    <div className="mx-auto flex flex-wrap items-center justify-between gap-y-2 px-4 py-3">
                        <LogoMark />
                        <div className="ml-auto flex items-center gap-3 text-xs sm:gap-4 sm:text-sm">
                            <a href="/agent-register" className="font-medium text-[#C0522B] hover:underline">
                                Become an Agent
                            </a>
                            <a href="/verify-agent" className="font-medium text-[#1B2A4A] hover:underline">
                                Verify an Agent
                            </a>
                        </div>
                    </div>
                </header>

                <main className="mx-auto max-w-6xl px-4 py-10">
                    {phase === 'loading' ? (
                        <div className="flex items-center justify-center gap-2 py-24 text-slate-500">
                            <Loader2 className="h-5 w-5 animate-spin" /> Loading portal...
                        </div>
                    ) : (
                        <div className="grid items-center gap-8 lg:grid-cols-2">
                            {/* brand panel */}
                            <div>
                                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C0522B]/30 bg-[#C0522B]/10 px-3 py-1 text-xs font-semibold text-[#C0522B]">
                                    <UserCheck className="h-3.5 w-3.5" /> AGENT PARTNERS ONLY
                                </span>
                                <h1
                                    className="mt-4 text-3xl font-bold tracking-tight text-[#1B2A4A] sm:text-4xl"
                                    style={{ fontFamily: 'Georgia, serif' }}
                                >
                                    Your Agent Portal
                                </h1>
                                <p className="mt-3 max-w-md text-slate-600">
                                    Track the schools you have brought on board, watch your commission grow, and get
                                    your shareable links and verified agent ID card - all in one place.
                                </p>
                                <div className="mt-6 space-y-3">
                                    {[
                                        { icon: School, text: 'See every school you referred and their approval status' },
                                        { icon: Wallet, text: 'Watch your pending and paid commission in real time' },
                                        { icon: BadgeCheck, text: 'Get your verified ID card with a scannable QR code' },
                                    ].map((b, i) => (
                                        <div key={i} className="flex items-start gap-3 rounded-xl bg-white/70 p-3">
                                            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1B2A4A]/10 text-[#1B2A4A]">
                                                <b.icon className="h-4 w-4" />
                                            </span>
                                            <p className="text-sm text-slate-700">{b.text}</p>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* auth card */}
                            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-lg sm:p-8">
                                <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                                    {(
                                        [
                                            { key: 'login', label: 'Sign In' },
                                            { key: 'claim', label: 'Set Up Access' },
                                        ] as { key: 'login' | 'claim'; label: string }[]
                                    ).map((t) => (
                                        <button
                                            key={t.key}
                                            onClick={() => {
                                                setAuthMode(t.key)
                                                setAuthError('')
                                            }}
                                            className={cn(
                                                'rounded-md px-3 py-2 text-sm font-medium transition-colors',
                                                authMode === t.key
                                                    ? 'bg-white text-[#1B2A4A] shadow-sm'
                                                    : 'text-slate-500 hover:text-slate-700'
                                            )}
                                        >
                                            {t.label}
                                        </button>
                                    ))}
                                </div>

                                {authError ? (
                                    <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                                        {authError}
                                    </div>
                                ) : null}

                                <div className="space-y-4">
                                    <div>
                                        <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="portal-email">
                                            Email address
                                        </label>
                                        <div className="relative">
                                            <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                                            <input
                                                id="portal-email"
                                                type="email"
                                                value={email}
                                                onChange={(e) => setEmail(e.target.value)}
                                                placeholder="you@example.com"
                                                className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-[#C0522B] focus:ring-2 focus:ring-[#C0522B]/20"
                                            />
                                        </div>
                                    </div>

                                    {authMode === 'claim' ? (
                                        <div>
                                            <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="portal-code">
                                                Referral code
                                            </label>
                                            <div className="relative">
                                                <ShieldCheck className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                                                <input
                                                    id="portal-code"
                                                    value={referralCode}
                                                    onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                                                    placeholder="e.g. SD-4KM7P2"
                                                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 font-mono text-sm uppercase tracking-wider outline-none focus:border-[#C0522B] focus:ring-2 focus:ring-[#C0522B]/20"
                                                />
                                            </div>
                                            <p className="mt-1 text-xs text-slate-500">
                                                Shown on your application success screen. Proves the account is yours.
                                            </p>
                                        </div>
                                    ) : null}

                                    <div>
                                        <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="portal-password">
                                            {authMode === 'claim' ? 'Create password' : 'Password'}
                                        </label>
                                        <div className="relative">
                                            <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                                            <input
                                                id="portal-password"
                                                type="password"
                                                value={password}
                                                onChange={(e) => setPassword(e.target.value)}
                                                placeholder={authMode === 'claim' ? 'At least 6 characters' : 'Your portal password'}
                                                className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-[#C0522B] focus:ring-2 focus:ring-[#C0522B]/20"
                                            />
                                        </div>
                                    </div>

                                    {authMode === 'claim' ? (
                                        <div>
                                            <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="portal-confirm">
                                                Confirm password
                                            </label>
                                            <div className="relative">
                                                <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                                                <input
                                                    id="portal-confirm"
                                                    type="password"
                                                    value={confirmPassword}
                                                    onChange={(e) => setConfirmPassword(e.target.value)}
                                                    placeholder="Type the password again"
                                                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-[#C0522B] focus:ring-2 focus:ring-[#C0522B]/20"
                                                />
                                            </div>
                                        </div>
                                    ) : null}

                                    <button
                                        onClick={submitAuth}
                                        disabled={busy}
                                        className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#C0522B] py-3 text-sm font-semibold text-white transition-colors hover:bg-[#a84524] disabled:opacity-60"
                                    >
                                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                                        {authMode === 'login' ? 'Sign In' : 'Set Up My Portal'}
                                    </button>

                                    <p className="text-center text-xs text-slate-500">
                                        {authMode === 'login' ? (
                                            <>
                                                First time here? Switch to <b>Set Up Access</b> and use your referral code.
                                            </>
                                        ) : (
                                            <>
                                                Already set a password? Switch back to <b>Sign In</b>.
                                            </>
                                        )}
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}
                </main>

                <footer className="border-t border-[#1B2A4A]/10 py-6 text-center text-xs text-slate-500">
                    SchoolDesk Agent Portal - school management software for Nigerian schools
                </footer>
            </div>
        )
    }

    // ---------- PORTAL VIEW ----------

    if (!data) return null
    const a = data.agent
    const registerUrl = `${origin}/app?ref=${a.referralCode}`
    const verifyUrl = `${origin}/verify-agent?code=${a.referralCode}`
    const shareText = `Register your school on SchoolDesk through my link: ${registerUrl} - and you can always verify I am a genuine agent here: ${verifyUrl}`
    const initials = a.fullName
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0])
        .join('')
        .toUpperCase()

    return (
        <div className="min-h-screen bg-[#FDF6F0]">
            {/* header */}
            <header className="bg-[#1B2A4A]">
                <div className="mx-auto flex flex-wrap items-center justify-between gap-y-2 px-4 py-3">
                    <LogoMark light />
                    <div className="flex items-center gap-3">
                        <div className="hidden text-right sm:block">
                            <p className="text-sm font-semibold text-white">{a.fullName}</p>
                            <p className="text-xs text-white/60">{a.referralCode}</p>
                        </div>
                        <button
                            onClick={logout}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-white/10"
                        >
                            <LogOut className="h-3.5 w-3.5" /> Sign Out
                        </button>
                    </div>
                </div>
            </header>

            <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
                {/* profile row */}
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                    {a.photoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                            src={a.photoUrl}
                            alt={a.fullName}
                            className="h-14 w-14 rounded-full border-2 border-[#E8A838] object-cover"
                        />
                    ) : (
                        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#1B2A4A] text-lg font-bold text-white">
                            {initials}
                        </span>
                    )}
                    <div>
                        <h1
                            className="text-2xl font-bold tracking-tight text-[#1B2A4A]"
                            style={{ fontFamily: 'Georgia, serif' }}
                        >
                            Welcome, {a.fullName.split(' ')[0]}
                        </h1>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
                            <StatusBadge status={a.status} />
                            {a.state ? (
                                <span className="inline-flex items-center gap-1">
                                    <MapPin className="h-3.5 w-3.5" /> {a.state}
                                </span>
                            ) : null}
                        </div>
                    </div>
                    <button
                        onClick={() => copy(a.referralCode, 'Referral code')}
                        className="sm:ml-auto inline-flex items-center gap-1.5 rounded-lg border border-[#1B2A4A]/20 bg-white px-3 py-2 text-sm font-semibold text-[#1B2A4A] hover:bg-slate-50"
                    >
                        <Copy className="h-4 w-4" /> {a.referralCode}
                    </button>
                </div>

                {/* status banners */}
                {a.status === 'pending' ? (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                            Your application is still under review. Once the SchoolDesk team approves you, your
                            referral links go live and schools can register through you.
                        </span>
                    </div>
                ) : null}
                {a.status === 'suspended' || a.status === 'declined' ? (
                    <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                        <ShieldX className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                            {a.status === 'suspended'
                                ? 'Your agent status has been revoked. Contact the SchoolDesk team if you believe this is a mistake.'
                                : 'Your application was declined.'}
                            {a.declineReason ? (
                                <span className="mt-1 block font-medium">Reason: {a.declineReason}</span>
                            ) : null}
                        </span>
                    </div>
                ) : null}

                {/* stats */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <MiniStat icon={Users} label="Schools Referred" value={String(data.stats.schoolsReferred)} tone="navy" />
                    <MiniStat icon={School} label="Approved Schools" value={String(data.stats.approvedSchools)} tone="emerald" />
                    <MiniStat icon={Wallet} label="Pending Payout" value={formatNGN(data.stats.pendingCommission)} tone="amber" />
                    <MiniStat icon={BadgeCheck} label="Total Paid Out" value={formatNGN(data.stats.paidCommission)} tone="orange" />
                </div>

                {/* A37-9 - messages with the Chyksys team */}
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            <MessageSquare className="h-4 w-4 text-[#1B2A4A]" />
                            <p className="font-semibold text-slate-800">Messages</p>
                            {msgUnread > 0 && (
                                <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                    {msgUnread} new
                                </span>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => loadMessages(token)}
                            disabled={msgLoading}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                        >
                            <RotateCcw className={cn('h-3 w-3', msgLoading && 'animate-spin')} /> Refresh
                        </button>
                    </div>

                    {/* thread */}
                    <div className="mt-3 max-h-80 space-y-3 overflow-y-auto rounded-lg border border-slate-100 bg-[#FDF6F0]/60 p-3">
                        {msgs.length === 0 && !msgLoading ? (
                            <p className="py-6 text-center text-xs text-slate-400">
                                No messages yet. The Chyksys team will reach you here, and you can write to them too.
                            </p>
                        ) : (
                            msgs.map((m) => {
                                const mine = m.sender === 'agent'
                                return (
                                    <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
                                        <div
                                            className={cn(
                                                'max-w-[85%] rounded-xl px-3 py-2 text-sm shadow-sm',
                                                mine ? 'bg-[#C0522B] text-white' : 'border border-slate-200 bg-white text-slate-800'
                                            )}
                                        >
                                            {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                                            {m.fileName && (
                                                <a
                                                    href={`/api/agent-messages/file?id=${m.id}&token=${encodeURIComponent(token)}`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className={cn(
                                                        'mt-1 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium underline-offset-2 hover:underline',
                                                        mine ? 'bg-[#C0522B]/80 text-white' : 'bg-slate-100 text-[#C0522B]'
                                                    )}
                                                >
                                                    <Paperclip className="h-3.5 w-3.5 shrink-0" />
                                                    <span className="truncate">{m.fileName}</span>
                                                    <Download className="h-3.5 w-3.5 shrink-0" />
                                                </a>
                                            )}
                                            <p className={cn('mt-1 text-[10px]', mine ? 'text-white/80' : 'text-slate-400')}>
                                                {msgTime(m.createdAt)}
                                            </p>
                                        </div>
                                    </div>
                                )
                            })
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
                            <button
                                type="button"
                                onClick={() => msgFileRef.current?.click()}
                                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-300 text-slate-500 hover:bg-slate-50"
                            >
                                <Paperclip className="h-4 w-4" />
                            </button>
                            <textarea
                                value={msgText}
                                onChange={(e) => setMsgText(e.target.value)}
                                placeholder="Write to the Chyksys team..."
                                rows={2}
                                className="max-h-28 min-h-[40px] flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#C0522B] focus:ring-2 focus:ring-[#C0522B]/20"
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault()
                                        sendMsg()
                                    }
                                }}
                            />
                            <button
                                type="button"
                                onClick={sendMsg}
                                disabled={msgSending || (!msgText.trim() && !msgFile)}
                                className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-[#1B2A4A] px-4 text-sm font-semibold text-white hover:bg-[#2a3d63] disabled:opacity-50"
                            >
                                {msgSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                            </button>
                        </div>
                        <p className="text-[10px] text-slate-400">
                            PDF, PNG, JPG or WEBP up to 5MB. Press Enter to send, Shift+Enter for a new line.
                        </p>
                    </div>
                </div>

                {/* referral toolkit + ID card */}
                <div className="grid gap-6 lg:grid-cols-3">
                    <div className="space-y-4 lg:col-span-2">
                        <h2
                            className="text-lg font-bold text-[#1B2A4A]"
                            style={{ fontFamily: 'Georgia, serif' }}
                        >
                            Referral Toolkit
                        </h2>
                        {a.status === 'approved' ? (
                            <>
                                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                                    <p className="text-sm font-semibold text-slate-700">School registration link</p>
                                    <p className="text-xs text-slate-500">
                                        Shares your referral code automatically when a school registers.
                                    </p>
                                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                                        <input
                                            readOnly
                                            value={registerUrl}
                                            className="w-full flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-600"
                                        />
                                        <div className="flex gap-2">
                                            <button
                                                onClick={() => copy(registerUrl, 'Registration link')}
                                                className="inline-flex items-center gap-1 rounded-lg bg-[#1B2A4A] px-3 py-2 text-xs font-semibold text-white hover:bg-[#2a3d63]"
                                            >
                                                <Copy className="h-3.5 w-3.5" /> Copy
                                            </button>
                                            <a
                                                href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                                            >
                                                WhatsApp
                                            </a>
                                        </div>
                                    </div>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                                    <p className="text-sm font-semibold text-slate-700">Proof link (verify page)</p>
                                    <p className="text-xs text-slate-500">
                                        Send this to any school that wants to confirm you are a genuine agent.
                                    </p>
                                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                                        <input
                                            readOnly
                                            value={verifyUrl}
                                            className="w-full flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-600"
                                        />
                                        <button
                                            onClick={() => copy(verifyUrl, 'Verify link')}
                                            className="inline-flex items-center gap-1 rounded-lg bg-[#1B2A4A] px-3 py-2 text-xs font-semibold text-white hover:bg-[#2a3d63]"
                                        >
                                            <Copy className="h-3.5 w-3.5" /> Copy
                                        </button>
                                    </div>
                                </div>
                            </>
                        ) : (
                            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">
                                Your referral links and ID card unlock as soon as your application is approved.
                            </div>
                        )}

                        {/* my schools */}
                        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                            <div className="border-b border-slate-100 px-4 py-3">
                                <p className="font-semibold text-slate-800">My Schools</p>
                            </div>
                            {data.schools.length === 0 ? (
                                <p className="px-4 py-8 text-center text-sm text-slate-500">
                                    No schools yet - share your registration link above to get started.
                                </p>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full min-w-[480px] text-sm">
                                        <thead>
                                            <tr className="border-b border-slate-100 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                                                <th className="px-4 py-2.5 font-medium">School</th>
                                                <th className="px-4 py-2.5 font-medium">Status</th>
                                                <th className="px-4 py-2.5 font-medium">Registered</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {data.schools.map((s) => (
                                                <tr key={s.id} className="border-b border-slate-50 last:border-0">
                                                    <td className="px-4 py-2.5 text-slate-800">{s.name}</td>
                                                    <td className="px-4 py-2.5">
                                                        <span
                                                            className={cn(
                                                                'rounded-full px-2 py-0.5 text-xs font-medium',
                                                                s.status === 'approved'
                                                                    ? 'bg-emerald-100 text-emerald-700'
                                                                    : s.status === 'pending'
                                                                        ? 'bg-amber-100 text-amber-700'
                                                                        : 'bg-red-100 text-red-700'
                                                            )}
                                                        >
                                                            {s.status}
                                                        </span>
                                                    </td>
                                                    <td className="px-4 py-2.5 text-slate-500">{formatDate(s.createdAt)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>

                        {/* my commissions */}
                        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                            <div className="border-b border-slate-100 px-4 py-3">
                                <p className="font-semibold text-slate-800">My Commission Ledger</p>
                            </div>
                            {data.commissions.length === 0 ? (
                                <p className="px-4 py-8 text-center text-sm text-slate-500">
                                    Commissions appear here once your referred schools are approved.
                                </p>
                            ) : (
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b border-slate-100 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                                            <th className="px-4 py-2.5 font-medium">School</th>
                                            <th className="px-4 py-2.5 font-medium">Amount</th>
                                            <th className="px-4 py-2.5 font-medium">Status</th>
                                            <th className="px-4 py-2.5 font-medium">Date</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.commissions.map((c) => (
                                            <tr key={c.id} className="border-b border-slate-50 last:border-0">
                                                <td className="px-4 py-2.5 text-slate-800">
                                                    {c.schoolName}
                                                    {c.note ? <span className="block text-xs text-slate-400">Ref: {c.note}</span> : null}
                                                </td>
                                                <td className="px-4 py-2.5 font-semibold text-slate-800">{formatNGN(c.amount)}</td>
                                                <td className="px-4 py-2.5">
                                                    <span
                                                        className={cn(
                                                            'rounded-full px-2 py-0.5 text-xs font-medium',
                                                            c.status === 'paid'
                                                                ? 'bg-emerald-100 text-emerald-700'
                                                                : 'bg-amber-100 text-amber-700'
                                                        )}
                                                    >
                                                        {c.status === 'paid' ? 'Paid' : 'Pending'}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-2.5 text-slate-500">
                                                    {c.status === 'paid' ? formatDate(c.paidAt) : formatDate(c.createdAt)}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                        </div>
                    </div>

                    {/* ID card */}
                    <div className="space-y-3">
                        <h2 className="text-lg font-bold text-[#1B2A4A]" style={{ fontFamily: 'Georgia, serif' }}>
                            Agent ID Card
                        </h2>
                        {a.status === 'approved' ? (
                            <div className="overflow-hidden rounded-2xl bg-[#1B2A4A] text-white shadow-xl">
                                <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
                                    <span
                                        className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#C0522B] font-bold text-white"
                                        style={{ fontFamily: 'Georgia, serif' }}
                                    >
                                        C
                                    </span>
                                    <div className="text-right">
                                        <p className="text-[10px] uppercase tracking-widest text-[#E8A838]">SchoolDesk</p>
                                        <p className="text-xs font-semibold text-white/90">Verified Agent</p>
                                    </div>
                                </div>
                                <div className="flex gap-4 px-5 py-5">
                                    <div className="min-w-0 flex-1">
                                        {a.photoUrl ? (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img
                                                src={a.photoUrl}
                                                alt={a.fullName}
                                                className="mb-3 h-16 w-16 rounded-lg border-2 border-[#E8A838] object-cover"
                                            />
                                        ) : (
                                            <span className="mb-3 flex h-16 w-16 items-center justify-center rounded-lg bg-white/10 text-xl font-bold text-[#E8A838]">
                                                {initials}
                                            </span>
                                        )}
                                        <p className="truncate text-lg font-bold" style={{ fontFamily: 'Georgia, serif' }}>
                                            {a.fullName}
                                        </p>
                                        <p className="font-mono text-sm tracking-wider text-[#E8A838]">{a.referralCode}</p>
                                        <p className="mt-1 text-xs text-white/60">
                                            Agent since {formatDate(a.approvedAt || a.createdAt)}
                                        </p>
                                    </div>
                                    <div className="flex flex-col items-center justify-center">
                                        <div className="rounded-lg bg-white p-2">
                                            <QRCodeSVG value={verifyUrl} size={92} />
                                        </div>
                                        <p className="mt-1.5 text-center text-[10px] leading-tight text-white/60">
                                            Scan to verify
                                            <br />
                                            this agent
                                        </p>
                                    </div>
                                </div>
                                <div className="border-t border-white/10 bg-white/5 px-5 py-3">
                                    <p className="text-[10px] leading-relaxed text-white/50">
                                        This card is only genuine if the QR code opens a SchoolDesk page showing
                                        <b> VERIFIED</b>. Anyone can check it free at {origin}/verify-agent
                                    </p>
                                </div>
                            </div>
                        ) : (
                            <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white/60 p-6 text-center text-sm text-slate-500">
                                <ShieldCheck className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                                Your verified ID card with QR code appears here after approval.
                            </div>
                        )}
                    </div>
                </div>
            </main>

            <footer className="border-t border-[#1B2A4A]/10 py-6 text-center text-xs text-slate-500">
                SchoolDesk Agent Portal - school management software for Nigerian schools
            </footer>
        </div>
    )
}