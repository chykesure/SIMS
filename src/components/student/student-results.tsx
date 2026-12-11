//src/components/student/student-result.tsx
'use client'

import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Award,
  Trophy,
  TrendingUp,
  Users,
  AlertCircle,
  BookOpen,
  Printer,
  FileText,
  X,
  GraduationCap,
  Loader2 as LoaderIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
// A46 — THE ONE REPORT CARD: identical to the Admin printout.
import ReportCardSheet, { buildPrintHTML } from '@/components/results/report-card-sheet'
import { getReportCardVisibility, type ReportCardVisibility } from '@/lib/report-card-settings'

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface Score {
  id: string
  subject: string
  firstCa: number
  secondCa: number
  thirdCa: number
  exam: number
  total: number
  grade: string
  remark: string
  position: number | null
  subjectTotalStudents: number | null
}

interface StudentRecord {
  attendance: number
  subjectsPassed: number
  subjectsFailed: number
  percentage: number
}

interface FilterOption {
  session: string
  term: string
}

interface AttendanceSummary {
  present: number
  absent: number
  late: number
  marked: number
  daysOpened: number
  windowKnown: boolean
}

interface ResultsData {
  student: { fullname: string; class: string; regNo: string; gender?: string; department?: string }
  session: string
  term: string
  scores: Score[]
  totalScore: number
  average: number
  subjectsTaken: number
  classPosition: number | null
  overallPosition: number | null
  totalStudents: number
  overallTotalStudents?: number
  studentRecord: StudentRecord | null
  teacherRemark: string
  principalRemark: string
  attendance: AttendanceSummary | null
  /* A46: same card data the Admin sheet prints from */
  nextTermBegins: string
  signature: { name: string; imageUrl: string } | null
  availableFilters: FilterOption[]
}

interface SchoolInfo {
  name: string
  logo: string | null
  motto: string | null
  address: string | null
  phone: string | null
  email: string | null
  website: string | null
  state: string | null
}

interface SchoolSettings {
  id: string
  caCount: number
  ca1Max: number
  ca2Max: number
  ca3Max: number
  ca1Label: string
  ca2Label: string
  ca3Label: string
  examMax: number
  examLabel: string
  totalMax: number
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function getGradeColor(grade: string) {
  switch (grade) {
    case 'A': return 'bg-emerald-100 text-emerald-700'
    case 'B': return 'bg-teal-100 text-teal-700'
    case 'C': return 'bg-yellow-100 text-yellow-700'
    case 'P': return 'bg-orange-100 text-orange-700'
    case 'F': return 'bg-red-100 text-red-700'
    case 'A1': return 'bg-emerald-100 text-emerald-700'
    case 'B2': return 'bg-teal-100 text-teal-700'
    case 'B3': return 'bg-cyan-100 text-cyan-700'
    case 'C4': return 'bg-sky-100 text-sky-700'
    case 'C5': return 'bg-blue-100 text-blue-700'
    case 'C6': return 'bg-indigo-100 text-indigo-700'
    case 'D7': return 'bg-yellow-100 text-yellow-700'
    case 'E8': return 'bg-orange-100 text-orange-700'
    case 'F9': return 'bg-red-100 text-red-700'
    default: return 'bg-slate-100 text-slate-700'
  }
}

function getPositionSuffix(pos: number) {
  if (pos === 1) return 'st'
  if (pos === 2) return 'nd'
  if (pos === 3) return 'rd'
  return 'th'
}


/* A45: every score figure prints at exactly 2 decimal places (53.33) —
   the same formatting the Admin/Teacher printed report card uses, so both
   printouts always agree. Also kills float dust like 879.9999999999999. */
function fmt2(n: number | null | undefined): string {
  const v = Number(n)
  return Number.isFinite(v) ? v.toFixed(2) : "0.00"
}


function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result ? { r: parseInt(result[1], 16), g: parseInt(result[2], 16), b: parseInt(result[3], 16) } : null;
}


const DEFAULT_SCHOOL_SETTINGS: SchoolSettings = {
  id: "",
  caCount: 1,
  ca1Max: 40,
  ca2Max: 20,
  ca3Max: 20,
  ca1Label: "1st CA",
  ca2Label: "2nd CA",
  ca3Label: "3rd CA",
  examMax: 60,
  examLabel: "Exam",
  totalMax: 100,
};

/**
 * Map stored CA fields to displayed CA columns based on caCount.
 *
 * For caCount=1: Derive CA from total - exam so it works regardless
 * of which DB field the score was stored in (handles legacy data
 * entered when caCount was different).
 *
 * For caCount>1: Read individual fields left-to-right.
 *
 * caCount=1 -> [total - exam]
 * caCount=2 -> [firstCa, secondCa]
 * caCount=3 -> [firstCa, secondCa, thirdCa]
 */
function mapCaScores(score: { firstCa: number; secondCa: number; thirdCa: number; exam: number; total: number }, caCount: number): number[] {
  if (caCount === 1) {
    return [(score.total || 0) - (score.exam || 0)];
  }
  const allCa = [score.firstCa, score.secondCa, score.thirdCa];
  return allCa.slice(0, caCount);
}

/* ------------------------------------------------------------------ */
/*  Report Card Styles                                                  */
/* ------------------------------------------------------------------ */


/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export function StudentResults() {
  const { tenant, user } = useAppStore()
  const [data, setData] = useState<ResultsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedSession, setSelectedSession] = useState('')
  const [selectedTerm, setSelectedTerm] = useState('')
  const [reportOpen, setReportOpen] = useState(false)
  const [reportLoading, setReportLoading] = useState(false)
  const [schoolSettings, setSchoolSettings] = useState<SchoolSettings>(DEFAULT_SCHOOL_SETTINGS)
  /* A46: the school's Report Card Display settings now apply to the student
     printout too — the same toggles the Admin sheet honours. */
  const visibility = useMemo(
    () => getReportCardVisibility(tenant?.id ?? null),
    [tenant?.id]
  )

  const primaryColor = tenant?.primaryColor || '#821329'

  /* ===== Fetch school settings ===== */
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/settings?type=school-settings")
        if (res.ok) { const d = await res.json(); if (d && d.id) setSchoolSettings(d) }
      } catch { /* use defaults */ }
    })()
  }, [])

  const fetchResults = useCallback(async (session?: string, term?: string) => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (session) params.set('session', session)
      if (term) params.set('term', term)
      const res = await fetch(`/api/portal/student/results?${params.toString()}`, {
        headers: { 'x-user-id': user?.id || '' },
      })
      const json = await res.json()
      if (json.success) {
        setData(json.data)
      } else {
        setError(json.message || 'Failed to load results')
      }
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setLoading(false)
    }
  }, [user?.id])

  useEffect(() => {
    fetchResults()
  }, [fetchResults])

  useEffect(() => {
    if (data?.session && !selectedSession) {
      setSelectedSession(data.session)
      if (data.term) setSelectedTerm(data.term)
    }
  }, [data, selectedSession])

  const handleSessionChange = (value: string) => setSelectedSession(value)
  const handleTermChange = (value: string) => setSelectedTerm(value)
  const handleApplyFilter = () => fetchResults(selectedSession, selectedTerm)

  // FIX: .filter(Boolean) removes empty strings from API that crash SelectItem
  const uniqueSessions = (data?.availableFilters
    ? [...new Set(data.availableFilters.map(f => f.session).filter(Boolean))]
    : [])
  const uniqueTerms = (data?.availableFilters
    ? [...new Set(data.availableFilters.map(f => f.term).filter(Boolean))]
    : [])

  /* ======== DYNAMIC CA COLUMNS ======== */
  const caCount = schoolSettings.caCount || 1

  const caLabels = useMemo(() => {
    if (caCount === 1) return ["CA"]
    return Array.from({ length: caCount }, (_, i) => `CA${i + 1}`)
  }, [caCount])

  /* ======== REPORT CARD ======== */
  const openReportCard = () => {
    setReportOpen(true)
    setReportLoading(true)
    setTimeout(() => setReportLoading(false), 300)
  }

  const handlePrint = () => {
    const printArea = document.getElementById("student-report-card-print-area")
    if (!printArea) return

    // A46: the SAME print pipeline as the Admin sheet — clone the card,
    // swap the watermarks and print through the shared buildPrintHTML, so
    // both printouts come out pixel-identical on A4.
    const cloned = printArea.cloneNode(true) as HTMLElement
    const screenWm = cloned.querySelector('[data-watermark-screen]')
    if (screenWm) (screenWm as HTMLElement).style.display = 'none'
    const printWm = cloned.querySelector('.watermark-overlay')
    if (printWm) (printWm as HTMLElement).style.display = 'block'

    const htmlContent = cloned.innerHTML
    const studentName = data?.student?.fullname || "Student"
    const printWindow = window.open("", "_blank", "width=800,height=1000")
    if (!printWindow) { alert("Please allow pop-ups to print the report card"); return }
    printWindow.document.write(buildPrintHTML(htmlContent, tenant?.primaryColor ?? null, studentName))
    printWindow.document.close()
    printWindow.focus()

    const images = printWindow.document.querySelectorAll("img")
    let imagesLoaded = 0
    let printCalled = false
    const tryPrint = () => { if (printCalled) return; printCalled = true; printWindow.print() }
    const checkAllLoaded = () => { imagesLoaded++; if (imagesLoaded >= images.length) setTimeout(tryPrint, 600) }
    if (images.length === 0) { setTimeout(tryPrint, 600) }
    else {
      images.forEach((img) => { if ((img as HTMLImageElement).complete) checkAllLoaded(); else { img.addEventListener("load", checkAllLoaded); img.addEventListener("error", checkAllLoaded) } })
      setTimeout(() => { if (!printCalled) tryPrint() }, 5000)
    }
    printWindow.addEventListener("afterprint", () => printWindow.close())
  }

  if (error) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <Card className="w-full max-w-md">
          <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-100">
              <AlertCircle className="h-6 w-6 text-red-600" />
            </div>
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button onClick={() => fetchResults(selectedSession, selectedTerm)} variant="outline" size="sm">
              Try Again
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">My Results</h1>
          <p className="text-sm text-muted-foreground">
            View your academic performance across sessions and terms
          </p>
        </div>
        {data && data.scores.length > 0 && (
          <Button
            onClick={openReportCard}
            className="gap-2"
            style={{ backgroundColor: primaryColor }}
          >
            <FileText className="h-4 w-4" />
            <span className="hidden sm:inline">View Report Card</span>
            <span className="sm:hidden">Report</span>
          </Button>
        )}
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Session</label>
              <Select value={selectedSession || undefined} onValueChange={handleSessionChange}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select session" />
                </SelectTrigger>
                <SelectContent>
                  {uniqueSessions.length > 0 ? (
                    uniqueSessions.map((s) => (
                      <SelectItem key={s} value={s}>{s}</SelectItem>
                    ))
                  ) : data?.session ? (
                    <SelectItem value={data.session} disabled>
                      {data.session}
                    </SelectItem>
                  ) : (
                    <SelectItem value="_none" disabled>
                      No sessions available
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="flex-1 space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Term</label>
              <Select value={selectedTerm || undefined} onValueChange={handleTermChange}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select term" />
                </SelectTrigger>
                <SelectContent>
                  {uniqueTerms.length > 0 ? (
                    uniqueTerms.map((t) => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))
                  ) : data?.term ? (
                    <SelectItem value={data.term} disabled>
                      {data.term}
                    </SelectItem>
                  ) : (
                    <SelectItem value="_none" disabled>
                      No terms available
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <Button onClick={handleApplyFilter} disabled={loading}>
              Apply Filter
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Summary Cards */}
      {!loading && data && data.scores.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="overflow-hidden">
            <CardContent className="flex items-center gap-3 p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: `${primaryColor}15` }}>
                <TrendingUp className="h-5 w-5" style={{ color: primaryColor }} />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Average Score</p>
                <p className="text-lg font-bold" style={{ color: primaryColor }}>{Number(data.average).toFixed(2)}%</p>
              </div>
            </CardContent>
          </Card>
          <Card className="overflow-hidden">
            <CardContent className="flex items-center gap-3 p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-50">
                <BookOpen className="h-5 w-5 text-amber-600" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Subjects Taken</p>
                <p className="text-lg font-bold text-amber-600">{data.subjectsTaken}</p>
              </div>
            </CardContent>
          </Card>
          <Card className="overflow-hidden">
            <CardContent className="flex items-center gap-3 p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50">
                <Trophy className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Class Position</p>
                <p className="text-lg font-bold text-blue-600">
                  {data.classPosition ? `${data.classPosition}${getPositionSuffix(data.classPosition)} of ${data.totalStudents}` : 'N/A'}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {data.overallPosition
                    ? `Overall: ${data.overallPosition}${getPositionSuffix(data.overallPosition)} of ${data.overallTotalStudents || data.totalStudents} in school`
                    : 'Overall: —'}
                </p>
              </div>
            </CardContent>
          </Card>
          <Card className="overflow-hidden">
            <CardContent className="flex items-center gap-3 p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100">
                <Award className="h-5 w-5 text-slate-600" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Total Score</p>
                <p className="text-lg font-bold text-slate-600">{data.totalScore}</p>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Results Table */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">
              {data?.session && data?.term
                ? `${data.session} — ${data.term}`
                : 'Exam Results'}
            </CardTitle>
            {data && data.scores.length > 0 && (
              <Badge variant="outline" className="text-xs">
                {data.student.fullname} &middot; {data.student.class}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map(i => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : data && data.scores.length > 0 ? (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[40px]">#</TableHead>
                      <TableHead>Subject</TableHead>
                      {caLabels.map((label, i) => (
                        <TableHead key={`ca-h-d-${i}`} className="text-center">{label}</TableHead>
                      ))}
                      <TableHead className="text-center">Exam</TableHead>
                      <TableHead className="text-center">Total</TableHead>
                      <TableHead className="text-center">Grade</TableHead>
                      <TableHead className="text-center">Position</TableHead>
                      <TableHead className="text-center">Remark</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.scores.map((score, index) => {
                      const mappedCa = mapCaScores(score, caCount)
                      return (
                        <TableRow key={score.id}>
                          <TableCell className="font-medium text-muted-foreground">{index + 1}</TableCell>
                          <TableCell className="font-medium">{score.subject}</TableCell>
                          {mappedCa.map((val, i) => (
                            <TableCell key={`ca-d-${i}`} className="text-center">{val}</TableCell>
                          ))}
                          <TableCell className="text-center">{score.exam}</TableCell>
                          <TableCell className="text-center font-bold">{fmt2(score.total)}</TableCell>
                          <TableCell className="text-center">
                            <Badge variant="secondary" className={cn('text-xs', getGradeColor(score.grade))}>
                              {score.grade}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-center">
                            {score.position && score.subjectTotalStudents ? (
                              <span className="text-xs">
                                <span className="font-semibold text-blue-600">
                                  {score.position}<sup className="text-[9px]">{getPositionSuffix(score.position)}</sup>
                                </span>
                                <span className="text-muted-foreground">/{score.subjectTotalStudents}</span>
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </TableCell>
                          <TableCell className="text-center text-xs text-muted-foreground">
                            {score.remark || '—'}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden space-y-3">
                {data.scores.map((score, index) => {
                  const mappedCa = mapCaScores(score, caCount)
                  return (
                    <div key={score.id} className="rounded-lg border p-3">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-xs font-medium">
                            {index + 1}
                          </span>
                          <span className="text-sm font-medium">{score.subject}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          {score.position && score.subjectTotalStudents && (
                            <Badge variant="outline" className="text-[10px] text-blue-600 border-blue-200 bg-blue-50">
                              {score.position}{getPositionSuffix(score.position)}/{score.subjectTotalStudents}
                            </Badge>
                          )}
                          <Badge variant="secondary" className={cn('text-xs', getGradeColor(score.grade))}>
                            {score.grade}
                          </Badge>
                        </div>
                      </div>
                      <div className={`grid gap-2 text-center ${caCount === 1 ? 'grid-cols-3' : caCount === 2 ? 'grid-cols-4' : 'grid-cols-5'}`}>
                        {mappedCa.map((val, i) => (
                          <div key={`ca-m-${i}`}>
                            <p className="text-[10px] text-muted-foreground">{caLabels[i]}</p>
                            <p className="text-sm font-medium">{val}</p>
                          </div>
                        ))}
                        <div>
                          <p className="text-[10px] text-muted-foreground">Exam</p>
                          <p className="text-sm font-medium">{score.exam}</p>
                        </div>
                        <div>
                          <p className="text-[10px] text-muted-foreground">Total</p>
                          <p className="text-sm font-bold">{fmt2(score.total)}</p>
                        </div>
                      </div>
                      {(score.remark || (score.position && score.subjectTotalStudents)) && (
                        <div className="flex items-center justify-between mt-2 pt-2 border-t border-muted/50">
                          {score.remark && (
                            <span className="text-[10px] text-muted-foreground italic">{score.remark}</span>
                          )}
                          {!score.position && !score.subjectTotalStudents && score.remark && <span />}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              {/* Student Record Info */}
              <div className="mt-4 rounded-lg border bg-muted/30 p-4">
                <h4 className="text-sm font-medium mb-2">Additional Information</h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div>
                    <p className="text-xs text-muted-foreground">Attendance</p>
                    {/* A42: real attendance figures from the Attendance module */}
                    <p className="text-sm font-medium">
                      {data.attendance && data.attendance.present + data.attendance.absent + data.attendance.late > 0
                        ? `${data.attendance.present + data.attendance.late} day${data.attendance.present + data.attendance.late === 1 ? '' : 's'} present`
                        : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Subjects Passed</p>
                    {/* A42: counted from the SAME subject list shown above, so the
                        numbers always tally with the printed report sheet */}
                    <p className="text-sm font-medium text-emerald-600">
                      {data.scores.filter(s => s.total >= 40).length}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Subjects Failed</p>
                    <p className="text-sm font-medium text-red-600">
                      {data.scores.filter(s => s.total < 40).length}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Percentage</p>
                    <p className="text-sm font-medium">{Number(data.average).toFixed(2)}%</p>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <BookOpen className="h-10 w-10 text-muted-foreground/50" />
              <p className="mt-3 text-sm font-medium text-muted-foreground">No results found</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Results for this session/term are not yet available
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ============ REPORT CARD DIALOG ============ */}
      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent className="max-w-[96vw] max-h-[94vh] overflow-y-auto p-0 [&>button]:hidden">
          <DialogHeader className="sr-only"><DialogTitle>Report Card</DialogTitle></DialogHeader>
          <div className="sticky top-0 z-10 flex items-center justify-end gap-2 bg-white border-b px-4 py-2">
            <Button variant="outline" size="sm" onClick={handlePrint} className="gap-2"><Printer className="h-4 w-4" /> Print Report</Button>
            <Button variant="destructive" size="sm" onClick={() => setReportOpen(false)} className="gap-2"><X className="h-4 w-4" /> Close</Button>
          </div>

          <div id="student-report-card-print-area" style={{ fontFamily: "'Segoe UI', Arial, sans-serif", color: "#000", background: "#fff", position: "relative" }}>
            {/* A46: ONE shared report card — the EXACT same sheet the Admin
                portal prints (same component, styles, live positions, 2-dp
                figures, attendance days, Grade, remarks, resumption date and
                principal signature). See report-card-sheet.tsx. */}
            {reportLoading ? (
              <div className="flex items-center justify-center py-16"><LoaderIcon className="h-7 w-7 animate-spin text-muted-foreground" /></div>
            ) : data && data.scores.length > 0 ? (
              <ReportCardSheet
                tenant={tenant}
                session={data.session}
                term={data.term}
                student={{
                  fullname: data.student.fullname,
                  regNo: data.student.regNo,
                  gender: data.student.gender,
                  department: data.student.department,
                  klass: data.student.class,
                  photoUrl: user?.imageUrl || null,
                }}
                scores={data.scores}
                caCount={caCount}
                caLabels={caLabels}
                examLabel={schoolSettings.examLabel}
                totalMax={schoolSettings.totalMax}
                classPosition={data.classPosition}
                classTotal={data.totalStudents}
                overallPosition={data.overallPosition}
                overallTotal={data.overallTotalStudents || 0}
                teacherRemark={data.teacherRemark}
                principalRemark={data.principalRemark}
                attendance={data.attendance ? { present: data.attendance.present, absent: data.attendance.absent, late: data.attendance.late, daysOpened: data.attendance.daysOpened } : null}
                noSchoolDays={data.attendance?.daysOpened || 0}
                nextTermBegins={data.nextTermBegins || ""}
                signature={data.signature}
                footerText={`Generated from ${tenant?.name || "School Management System"} · ${new Date().toLocaleDateString("en-NG", { year: "numeric", month: "long", day: "numeric" })}`}
                showWatermark={!!tenant?.logo}
                visibility={visibility}
              />
            ) : (
              <p className="py-8 text-center text-muted-foreground">No results available to generate report card.</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}