"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { toast } from "sonner";
import { useAppStore } from "@/store/index";
import {
  Award,
  FileText,
  Printer,
  Loader2 as Loader2Icon,
  RefreshCw,
  ArrowLeft,
  Users,
  TrendingUp,
  CheckCircle2,
  XCircle,
  X,
  Trophy,
  Settings2,
  MessageSquareText,
  Wand2,
  CalendarDays,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  type ReportCardVisibility,
  getReportCardVisibility,
  saveReportCardVisibility,
} from "@/lib/report-card-settings";
import { ReportCardSettingsDialog } from "@/components/results/report-card-settings-dialog";
// A46 — THE ONE REPORT CARD: both portals render this exact sheet.
import ReportCardSheet, {
  buildPrintHTML,
  overallGrade,
  ordinal,
  fmt2,
  type TermScoreInfo,
  type StudentCumulativeInfo,
  type SubjectCumulativeData,
} from "@/components/results/report-card-sheet";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface Session {
  id: string;
  sessionOne: string;
  sessionTwo: string;
  active: string;
}

interface ClassItem {
  id: string;
  title: string;
}

interface StudentRecord {
  id: string;
  session: string;
  class: string;
  term: string;
  fullname: string;
  totalScore: number;
  average: number;
  percentage: number;
  subjectsTaken: number;
  subjectsPassed: number;
  subjectsFailed: number;
  classPosition: number;
  overallPosition: number;
  totalStudents: number;
}

interface ExamScoreDetail {
  id: string;
  fullname: string;
  subject: string;
  firstCa: number;
  secondCa: number;
  thirdCa: number;
  exam: number;
  total: number;
}

interface StudentData {
  id: string;
  regNo: string;
  fullname: string;
  gender: string;
  class: string;
  imageUrl: string;
  dateOfBirth: string;
  department: string;
}

/* One row of the Report Card Remarks grid (per student) */
interface RemarksRow {
  id: string;
  regNo: string;
  fullname: string;
  teacherRemark: string;
  principalRemark: string;
}

/* Student attendance figures for the printed report sheet */
interface AttendanceSummary {
  present: number;
  absent: number;
  late: number;
  excused: number;
  marked: number;
  windowKnown: boolean;
  daysOpened: number;
}

interface SchoolSettings {
  id: string;
  caCount: number;
  ca1Max: number;
  ca2Max: number;
  ca3Max: number;
  ca1Label: string;
  ca2Label: string;
  ca3Label: string;
  examMax: number;
  examLabel: string;
  totalMax: number;
}

interface CumulativeApiResponse {
  success: boolean;
  data?: {
    subjects: SubjectCumulativeData[];
    currentTerm: number;
    maxAvailableTerms: number;
    requestedTerms: number;
    missingTerms: number[];
  };
}


const TERM_CARDS = [
  { term: "First Term", gradient: "from-emerald-600 to-teal-700", accent: "border-emerald-200" },
  { term: "Second Term", gradient: "from-amber-600 to-orange-700", accent: "border-amber-200" },
  { term: "Third Term", gradient: "from-rose-600 to-pink-700", accent: "border-rose-200" },
] as const;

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


function normalizeName(name: string): string {
  return (name || "").toLowerCase().replace(/\s+/g, " ").trim();
}





/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export default function ResultView() {
  const { tenant } = useAppStore();

  const [sessions, setSessions] = useState<Session[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [records, setRecords] = useState<StudentRecord[]>([]);

  const [selectedTerm, setSelectedTerm] = useState("");
  const [selectedSession, setSelectedSession] = useState("");
  const [selectedClass, setSelectedClass] = useState("");

  const [loading, setLoading] = useState(false);
  const [computing, setComputing] = useState(false);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportStudent, setReportStudent] = useState<StudentRecord | null>(null);
  const [reportScores, setReportScores] = useState<ExamScoreDetail[]>([]);
  const [reportLoading, setReportLoading] = useState(false);

  const [studentData, setStudentData] = useState<StudentData | null>(null);
  const [teacherRemark, setTeacherRemark] = useState("");
  const [principalRemark, setPrincipalRemark] = useState("");
  const [teacherSignature, setTeacherSignature] = useState<{ name: string; imageUrl: string } | null>(null);
  const [principalSignature, setPrincipalSignature] = useState<{ name: string; imageUrl: string } | null>(null);
  const [resumptionInfo, setResumptionInfo] = useState<{ openTerm: string; nextTerm: string; noSchoolOpen: number } | null>(null);
  const [overallTotalStudents, setOverallTotalStudents] = useState(0);

  const [schoolSettings, setSchoolSettings] = useState<SchoolSettings>(DEFAULT_SCHOOL_SETTINGS);

  const [visibility, setVisibility] = useState<ReportCardVisibility>(() =>
    getReportCardVisibility(tenant?.id ?? null)
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

  /* ===== CUMULATIVE STATE (Option E) ===== */
  const [cumulativeData, setCumulativeData] = useState<Record<string, SubjectCumulativeData>>({});
  const [cumulativeInfo, setCumulativeInfo] = useState<{
    currentTerm: number;
    maxAvailableTerms: number;
    requestedTerms: number;
    missingTerms: number[];
  } | null>(null);
  /* ===== FALLBACK SUBJECT RANK (for first term when cumulative API is skipped) ===== */
  const [subjectRanks, setSubjectRanks] = useState<Record<string, number>>({});

  /* ===== REPORT CARD REMARKS DIALOG (per-student grid + mail-merge) ===== */
  const [remarksOpen, setRemarksOpen] = useState(false);
  const [remarksTab, setRemarksTab] = useState("grid");
  const [remarksRows, setRemarksRows] = useState<RemarksRow[]>([]);
  const [remarksLoading, setRemarksLoading] = useState(false);
  const [remarksSaving, setRemarksSaving] = useState(false);
  const [mergeText, setMergeText] = useState("");
  const [mergeTarget, setMergeTarget] = useState("teacher");
  const [mergeOnlyEmpty, setMergeOnlyEmpty] = useState(true);

  /* School remark bank (Settings -> Remarks): rows saved WITHOUT a student
     name act as the standard remark list shown in the dropdowns */
  const [teacherBank, setTeacherBank] = useState<string[]>([]);
  const [principalBank, setPrincipalBank] = useState<string[]>([]);

  /* ===== TERM INFO (dates power the attendance line on the sheet) ===== */
  const [termDaysOpened, setTermDaysOpened] = useState("");
  const [termOpenDate, setTermOpenDate] = useState("");
  const [termNextDate, setTermNextDate] = useState("");
  const [termInfoSaving, setTermInfoSaving] = useState(false);

  /* ===== STUDENT ATTENDANCE for the printed report card ===== */
  const [reportAttendance, setReportAttendance] = useState<AttendanceSummary | null>(null);

  const printAreaRef = useRef<HTMLDivElement>(null);

  /* ================================================================ */
  /*  Fetch master data                                                */
  /* ================================================================ */

  useEffect(() => {
    (async () => {
      try {
        const [sRes, cRes] = await Promise.all([fetch("/api/sessions"), fetch("/api/classes")]);
        const sData: Session[] = sRes.ok ? await sRes.json() : [];
        const cData: ClassItem[] = cRes.ok ? await cRes.json() : [];
        setSessions(sData);
        setClasses(cData);
        const active = sData.find((s) => s.active === "Yes");
        if (active) setSelectedSession(`${active.sessionOne}/${active.sessionTwo}`);
      } catch { /* ignore */ }
    })();
  }, []);

  /* ================================================================ */
  /*  Fetch school settings                                             */
  /* ================================================================ */

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/settings?type=school-settings");
        if (res.ok) { const data = await res.json(); if (data && data.id) setSchoolSettings(data); }
      } catch { /* use defaults */ }
    })();
  }, []);

  /* ================================================================ */
  /*  Compute results                                                  */
  /* ================================================================ */

  const computeResults = useCallback(async () => {
    if (!selectedSession || !selectedClass || !selectedTerm) { toast.error("Please select session, class and term"); return; }
    setComputing(true); setLoading(true);
    try {
      const params = new URLSearchParams({ session: selectedSession, class: selectedClass, term: selectedTerm });
      const res = await fetch(`/api/results/compute?${params}`);
      const data = await res.json();
      if (!res.ok || !data.success) { toast.error(data.message || "Failed to compute results"); return; }
      toast.success(data.message);
      const recRes = await fetch(`/api/results?${params}`);
      if (recRes.ok) {
        const allRecs = await recRes.json();

        // Fetch current active students for this class AND all students (no class filter)
        // so we catch students who may have been deleted entirely
        const [studentsInClassRes, allStudentsRes] = await Promise.all([
          fetch(`/api/students?class=${encodeURIComponent(selectedClass)}`),
          fetch(`/api/students`),
        ]);
        const activeStudentNames = new Set<string>();
        if (studentsInClassRes.ok) {
          const classStudents = await studentsInClassRes.json();
          for (const s of classStudents) {
            if (s.fullname) activeStudentNames.add((s.fullname || "").toLowerCase());
          }
        }
        if (allStudentsRes.ok) {
          const allStudents = await allStudentsRes.json();
          for (const s of allStudents) {
            if (s.fullname) activeStudentNames.add((s.fullname || "").toLowerCase());
          }
        }

        // Also fetch actual exam scores to filter students who have no scores
        const scoreRes = await fetch(`/api/exams?${params}`);
        let studentsWithScores = new Set<string>();
        if (scoreRes.ok) {
          const scores = await scoreRes.json();
          studentsWithScores = new Set(scores.map((s: any) => s.fullname));
        }
        // Only show students who actually have exam scores AND are still in the student list
        const filteredRecs = allRecs.filter((r: any) =>
          studentsWithScores.has(r.fullname) && activeStudentNames.has((r.fullname || "").toLowerCase())
        );
        setRecords(filteredRecs);

        // A46 — Overall Position is now ranked LIVE by the API for the whole
        // school, and every row carries the live "out of N in school"
        // figure. No extra client fetch, no stale class-size fallback.
        const liveOverall = (filteredRecs[0] as (StudentRecord & { overallTotal?: number }) | undefined)?.overallTotal || 0;
        setOverallTotalStudents(liveOverall);
      }
    } catch { toast.error("Network error"); }
    finally { setComputing(false); setLoading(false); }
  }, [selectedSession, selectedClass, selectedTerm]);

  useEffect(() => {
    if (selectedSession && selectedClass && selectedTerm) computeResults();
  }, [selectedSession, selectedClass, selectedTerm, computeResults]);

  /* ================================================================ */
  /*  Report card remarks dialog                                       */
  /* ================================================================ */

  function updateRemarksRow(id: string, field: "teacherRemark" | "principalRemark", value: string) {
    setRemarksRows((rows) => rows.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  }

  /* Dropdown options for a remark cell = school remark bank + every value
     already typed or saved in this class, so the current text always shows */
  function remarkOptionsFor(field: "teacherRemark" | "principalRemark"): string[] {
    const bank = field === "teacherRemark" ? teacherBank : principalBank;
    return [...new Set([...bank, ...remarksRows.map((r) => r[field]).filter((v) => v.trim())])];
  }

  /* Replace {name} / {firstname} tokens with this student's name */
  function mergePreview(name: string, text: string): string {
    const first = name.trim().split(/\s+/)[0] || name;
    return text.replace(/\{firstname\}/gi, first).replace(/\{name\}/gi, name);
  }

  async function loadRemarksRows() {
    if (!selectedSession || !selectedClass || !selectedTerm) {
      toast.error("Please select session, class and term first");
      return;
    }
    setRemarksLoading(true);
    try {
      const params = new URLSearchParams({ session: selectedSession, term: selectedTerm, class: selectedClass });
      const [res, tbRes, pbRes] = await Promise.all([
        fetch(`/api/results/remarks?${params}`),
        fetch("/api/settings?type=teacher-remarks"),
        fetch("/api/settings?type=principal-remarks"),
      ]);
      /* Bank entries = remark rows without a student name (generic templates) */
      const extractBank = (rows: { remark?: string; studentName?: string }[]) =>
        [...new Set(rows.filter((r) => !r.studentName && r.remark?.trim()).map((r) => (r.remark || "").trim()))];
      if (tbRes.ok) setTeacherBank(extractBank(await tbRes.json()));
      if (pbRes.ok) setPrincipalBank(extractBank(await pbRes.json()));
      const json = await res.json();
      if (json.success) {
        setRemarksRows(json.data.students);
      } else {
        toast.error(json.message || "Failed to load remarks");
      }
    } catch {
      toast.error("Network error");
    } finally {
      setRemarksLoading(false);
    }
  }

  /* Pre-fill the term info fields from the saved resumption record */
  async function loadTermInfo() {
    if (!selectedSession || !selectedTerm) return;
    try {
      const res = await fetch("/api/settings?type=resumptions");
      if (!res.ok) return;
      const rows = await res.json();
      const m = rows.find((r: any) => r.session === selectedSession && r.term === selectedTerm);
      if (m) {
        setTermDaysOpened(m.noSchoolOpen ? String(m.noSchoolOpen) : "");
        setTermOpenDate(/^\d{4}-\d{2}-\d{2}/.exec(m.openTerm || "")?.[0] || "");
        setTermNextDate(/^\d{4}-\d{2}-\d{2}/.exec(m.nextTerm || "")?.[0] || "");
      } else {
        setTermDaysOpened(""); setTermOpenDate(""); setTermNextDate("");
      }
    } catch { /* silent */ }
  }

  async function openRemarksDialog() {
    setRemarksOpen(true);
    setRemarksTab("grid");
    loadTermInfo();
    await loadRemarksRows();
  }

  async function saveTermInfo() {
    if (!selectedSession || !selectedTerm) return;
    setTermInfoSaving(true);
    try {
      const label = termNextDate
        ? new Date(`${termNextDate}T00:00:00`).toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" })
        : "";
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "resumption",
          session: selectedSession,
          term: selectedTerm,
          openTerm: termOpenDate,
          nextTerm: termNextDate,
          nextTermLabel: label,
          noSchoolOpen: Number(termDaysOpened) || 0,
        }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success("Term info saved - the report sheet attendance line is ready");
        setResumptionInfo({ openTerm: termOpenDate, nextTerm: label, noSchoolOpen: Number(termDaysOpened) || 0 });
      } else {
        toast.error(json.message || "Failed to save term info");
      }
    } catch {
      toast.error("Network error");
    } finally {
      setTermInfoSaving(false);
    }
  }

  async function saveRemarksRows() {
    if (!selectedSession || !selectedTerm) return;
    setRemarksSaving(true);
    try {
      const entries = remarksRows.map((r) => ({
        studentName: r.fullname,
        teacherRemark: r.teacherRemark,
        principalRemark: r.principalRemark,
      }));
      const res = await fetch("/api/results/remarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session: selectedSession, term: selectedTerm, entries }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success(json.message || "Remarks saved - they now show on the report cards");
        setRemarksOpen(false);
      } else {
        toast.error(json.message || "Failed to save remarks");
      }
    } catch {
      toast.error("Network error");
    } finally {
      setRemarksSaving(false);
    }
  }

  function applyMailMerge() {
    if (!mergeText.trim()) {
      toast.error("Type the message first");
      return;
    }
    setRemarksRows((rows) =>
      rows.map((r) => {
        const filled = mergePreview(r.fullname, mergeText);
        if (mergeTarget === "teacher" || mergeTarget === "both") {
          if (!mergeOnlyEmpty || !r.teacherRemark.trim()) r = { ...r, teacherRemark: filled };
        }
        if (mergeTarget === "principal" || mergeTarget === "both") {
          if (!mergeOnlyEmpty || !r.principalRemark.trim()) r = { ...r, principalRemark: filled };
        }
        return r;
      })
    );
    setRemarksTab("grid");
    toast.success("Filled - review the grid, then press Save all remarks");
  }

  /* ================================================================ */
  /*  Report card                                                      */
  /* ================================================================ */

  async function openReportCard(record: StudentRecord) {
    // Force fullname to uppercase so it matches the Student table (which stores names in ALL CAPS)
    record = { ...record, fullname: (record.fullname || "").toUpperCase() };
    setReportStudent(record); setReportOpen(true); setReportLoading(true);
    setStudentData(null); setTeacherRemark(""); setPrincipalRemark("");
    setTeacherSignature(null); setPrincipalSignature(null); setResumptionInfo(null);
    setReportAttendance(null);
    setCumulativeData({}); setCumulativeInfo(null); setSubjectRanks({});
    try {
      const params = new URLSearchParams({ session: selectedSession, class: selectedClass, term: selectedTerm, fullname: record.fullname });
      const [scoreRes, studentRes, remarksRes, signaturesRes, resumptionRes] = await Promise.all([
        /* A42: countable=1 -> same subject rule as /api/results/compute, so
           the subject list printed here, the stored average and the
           passed/failed counts always agree */
        fetch(`/api/exams?${params}&countable=1`), fetch(`/api/students?q=${encodeURIComponent(record.fullname)}`),
        /* A42: ONE remark lookup (same rule the student portal uses) */
        fetch(`/api/results/remarks?${params}`),
        fetch("/api/settings?type=signatures"), fetch("/api/settings?type=resumptions"),
      ]);

      /* Current term scores - saved to local var for reuse in cumulative calc */
      let currentTermFiltered: ExamScoreDetail[] = [];
      if (scoreRes.ok) {
        const scores = await scoreRes.json();
        if (!scores || scores.length === 0) {
          toast.error("No scores found for this student. Scores must be entered first.");
          setReportLoading(false);
          setReportOpen(false);
          return;
        }
        /* Hide subjects where both CA and Exam are 0 */
        const filtered = (scores || []).filter((s: any) => {
          const caTotal = (s.firstCa || 0) + (s.secondCa || 0) + (s.thirdCa || 0);
          const examVal = Number(s.exam) || 0;
          return caTotal > 0 || examVal > 0;
        });
        currentTermFiltered = filtered as ExamScoreDetail[];
        setReportScores(filtered);
      } else {
        setReportScores([]);
      }

      if (studentRes.ok) {
        const students = await studentRes.json();
        let matched = students.find((s: StudentData) =>
          normalizeName(s.fullname) === normalizeName(record.fullname)
        ) || null;

        // If student found but has no image, try fallback to User table (portal uploads go there)
        if (matched && !matched.imageUrl) {
          try {
            const userRes = await fetch(`/api/users`);
            if (userRes.ok) {
              const users = await userRes.json();
              // Match by studentId first (most reliable), then by username, then by email/regNo
              const matchedUser = users.find((u: any) =>
                u.studentId === matched.id ||
                ((u.role || "").toLowerCase() === "student" && (u.username || "").toLowerCase().trim() === record.fullname.toLowerCase().trim()) ||
                ((u.role || "").toLowerCase() === "student" && (u.email || "").toLowerCase().trim() === (matched?.regNo || "").toLowerCase().trim())
              );
              if (matchedUser?.imageUrl) {
                matched = { ...matched, imageUrl: matchedUser.imageUrl };
              }
            }
          } catch { /* silent fallback */ }
        }

        // If student NOT found in Student table at all, try User table as last resort
        if (!matched) {
          try {
            const userRes = await fetch(`/api/users`);
            if (userRes.ok) {
              const users = await userRes.json();
              const matchedUser = users.find((u: any) =>
                (u.role || "").toLowerCase() === "student" &&
                normalizeName(u.username) === normalizeName(record.fullname)
              );
              if (matchedUser) {
                matched = {
                  id: matchedUser.studentId || "",
                  regNo: matchedUser.email || "",
                  fullname: matchedUser.username || record.fullname,
                  gender: "",
                  class: record.class || "",
                  imageUrl: matchedUser.imageUrl || "",
                  dateOfBirth: "",
                  department: "",
                };
              }
            }
          } catch { /* silent fallback */ }
        }
        setStudentData(matched);
      }

      /* A42: remarks come from the SAME normalized lookup the remarks dialog
         and the student portal use (per-student rows only, exact session +
         term). The old fuzzy find over ALL tenant rows could show a generic
         bank remark for every student or miss saved remarks entirely. */
      if (remarksRes.ok) {
        const rj = await remarksRes.json();
        if (rj?.success && rj?.data) {
          setTeacherRemark(rj.data.teacherRemark || "");
          setPrincipalRemark(rj.data.principalRemark || "");
        }
      }

      if (signaturesRes.ok) {
        const sigs = await signaturesRes.json();
        if (sigs.teacherSignature) setTeacherSignature(sigs.teacherSignature);
        if (sigs.principalSignature) setPrincipalSignature(sigs.principalSignature);
      }

      if (resumptionRes.ok) {
        const resumptions = await resumptionRes.json();
        const m = resumptions.find((r: any) => r.session === selectedSession && r.term === selectedTerm);
        if (m) setResumptionInfo({ openTerm: m.openTerm, nextTerm: m.nextTermLabel || m.nextTerm, noSchoolOpen: m.noSchoolOpen });
      }

      /* ===== ATTENDANCE for the term (from the Attendance module) ===== */
      try {
        const atParams = new URLSearchParams({ session: selectedSession, term: selectedTerm, class: selectedClass, fullname: record.fullname });
        const atRes = await fetch(`/api/results/attendance?${atParams}`);
        if (atRes.ok) {
          const atJson = await atRes.json();
          if (atJson.success) setReportAttendance(atJson.data);
        }
      } catch { /* attendance is optional decoration */ }

      /* ===== CUMULATIVE: Direct fetch per previous term (reliable) ===== */
      const termNum = selectedTerm === "First Term" ? 1 : selectedTerm === "Second Term" ? 2 : 3;
      if (termNum >= 2) {
        try {
          const prevTermNames: Record<number, string> = { 1: "First Term", 2: "Second Term" };
          const prevScoresMap: Record<number, ExamScoreDetail[]> = {};

          // Fetch each previous term's scores directly for this student
          const prevFetches: Promise<void>[] = [];
          for (let t = 1; t < termNum; t++) {
            const tNum = t;
            prevFetches.push(
              (async () => {
                try {
                  const p = new URLSearchParams({
                    session: selectedSession,
                    class: selectedClass,
                    term: prevTermNames[tNum],
                    fullname: record.fullname,
                    countable: "1",
                  });
                  const r = await fetch(`/api/exams?${p}`);
                  if (r.ok) {
                    prevScoresMap[tNum] = await r.json();
                  }
                } catch { /* individual term fetch failed, skip */ }
              })()
            );
          }
          await Promise.all(prevFetches);

          // Also fetch ALL class scores for each term (for ranking)
          const classScoresMap: Record<number, ExamScoreDetail[]> = {};
          const classFetches: Promise<void>[] = [];
          for (let t = 1; t <= termNum; t++) {
            const tNum = t;
            classFetches.push(
              (async () => {
                try {
                  const p = new URLSearchParams({
                    session: selectedSession,
                    class: selectedClass,
                    term: tNum === 1 ? "First Term" : tNum === 2 ? "Second Term" : "Third Term",
                  });
                  const r = await fetch(`/api/exams?${p}`);
                  if (r.ok) {
                    classScoresMap[tNum] = await r.json();
                  }
                } catch { /* skip */ }
              })()
            );
          }
          await Promise.all(classFetches);

          // Use the current term scores saved earlier (before response body was consumed)
          const currentScores = currentTermFiltered;

          // Build cumulative data structure (same shape as before, so rendering code works unchanged)
          const dataMap: Record<string, SubjectCumulativeData> = {};
          const availableTermsSet = new Set<number>();
          const allSubjects = new Set<string>();

          // Collect all subjects across all terms for this student
          for (let t = 1; t <= termNum; t++) {
            const termScores = t < termNum ? (prevScoresMap[t] || []) : currentScores;
            for (const sc of termScores) {
              allSubjects.add(sc.subject);
              if (sc.total > 0) availableTermsSet.add(t);
            }
          }

          // Track missing terms
          const missingTerms: number[] = [];
          for (let t = 1; t < termNum; t++) {
            if (!availableTermsSet.has(t)) missingTerms.push(t);
          }
          const maxAvailableTerms = availableTermsSet.size || 1;

          // Build per-subject cumulative data for this student + class ranks
          for (const subjectName of allSubjects) {
            const stuTermScores: Record<number, TermScoreInfo> = {};
            let cumTotal = 0;
            let termsWithData = 0;

            for (let t = 1; t <= termNum; t++) {
              const termScores = t < termNum ? (prevScoresMap[t] || []) : currentScores;
              const sc = termScores.find(
                (s) => s.subject.toLowerCase() === subjectName.toLowerCase()
              );
              if (sc && sc.total > 0) {
                const hasCA = (sc.firstCa > 0 || sc.secondCa > 0 || sc.thirdCa > 0);
                const isAbsent = (sc.exam === 0 || sc.exam == null) && hasCA;
                stuTermScores[t] = {
                  score: sc.total,
                  source: isAbsent ? "absent" : "exam",
                };
                if (!isAbsent) {
                  cumTotal += sc.total;
                  termsWithData++;
                }
              }
            }

            const cumAvg = termsWithData > 0
              ? parseFloat((cumTotal / termsWithData).toFixed(1))
              : 0;

            // Build full students list for this subject (for ranking)
            const allClassStudents: StudentCumulativeInfo[] = [];
            const classAllTermScores: Record<number, ExamScoreDetail[]> = {};
            for (let t = 1; t <= termNum; t++) {
              classAllTermScores[t] = classScoresMap[t] || [];
            }

            // Get unique students who have this subject across any term
            const studentNames = new Set<string>();
            for (let t = 1; t <= termNum; t++) {
              for (const s of classAllTermScores[t]) {
                if (s.subject.toLowerCase() === subjectName.toLowerCase() && s.total > 0) {
                  studentNames.add(s.fullname);
                }
              }
            }

            for (const stuName of studentNames) {
              const sTermScores: Record<number, TermScoreInfo> = {};
              let sCumTotal = 0;
              let sTermsData = 0;

              for (let t = 1; t <= termNum; t++) {
                const sc = classAllTermScores[t].find(
                  (s) => s.fullname.toLowerCase() === stuName.toLowerCase() && s.subject.toLowerCase() === subjectName.toLowerCase()
                );
                if (sc && sc.total > 0) {
                  const hasCA = (sc.firstCa > 0 || sc.secondCa > 0 || sc.thirdCa > 0);
                  const isAbsent = (sc.exam === 0 || sc.exam == null) && hasCA;
                  sTermScores[t] = { score: sc.total, source: isAbsent ? "absent" : "exam" };
                  if (!isAbsent) { sCumTotal += sc.total; sTermsData++; }
                }
              }

              const sCumAvg = sTermsData > 0
                ? parseFloat((sCumTotal / sTermsData).toFixed(1))
                : 0;

              allClassStudents.push({
                studentId: stuName,
                studentName: stuName,
                regNumber: "",
                termScores: sTermScores,
                availableTermsCount: sTermsData,
                cumulativeTotal: parseFloat(sCumTotal.toFixed(1)),
                cumulativeAvg: sCumAvg,
                rank: 0,
              });
            }

            // Sort and rank
            allClassStudents.sort((a, b) => b.cumulativeAvg - a.cumulativeAvg);
            for (let i = 0; i < allClassStudents.length; i++) {
              if (i === 0) {
                allClassStudents[i].rank = 1;
              } else if (allClassStudents[i].cumulativeAvg < allClassStudents[i - 1].cumulativeAvg) {
                allClassStudents[i].rank = i + 1;
              } else {
                allClassStudents[i].rank = allClassStudents[i - 1].rank;
              }
            }

            dataMap[subjectName] = {
              subjectId: subjectName,
              students: allClassStudents,
            };
          }

          setCumulativeData(dataMap);
          setCumulativeInfo({
            currentTerm: termNum,
            maxAvailableTerms,
            requestedTerms: termNum,
            missingTerms,
          });
        } catch (err) {
          console.warn("[ReportCard] Direct cumulative fetch failed:", err);
          toast.warning("Some previous term scores could not be loaded. Check your network and reopen the report card.");
        }
      } else {
        setCumulativeData({});
        setCumulativeInfo(null);
      }

      /* ===== FALLBACK: Compute subject ranks from ALL class scores ===== */
      try {
        const allScoresParams = new URLSearchParams({
          session: selectedSession,
          class: selectedClass,
          term: selectedTerm,
        });
        const allScoresRes = await fetch(`/api/exams?${allScoresParams}`);
        if (allScoresRes.ok) {
          const allClassScores: ExamScoreDetail[] = await allScoresRes.json();
          const subjectScoreMap = new Map<string, { fullname: string; total: number }[]>();
          for (const sc of allClassScores) {
            if (!subjectScoreMap.has(sc.subject)) subjectScoreMap.set(sc.subject, []);
            subjectScoreMap.get(sc.subject)!.push({ fullname: sc.fullname, total: sc.total });
          }
          const ranks: Record<string, number> = {};
          for (const [subject, entries] of subjectScoreMap) {
            entries.sort((a, b) => b.total - a.total);
            let rank = 1;
            entries.forEach((entry, idx) => {
              if (idx > 0 && entry.total < entries[idx - 1].total) {
                rank = idx + 1;
              }
              if (entry.fullname.toLowerCase() === record.fullname.toLowerCase()) {
                ranks[subject] = rank;
              }
            });
          }
          setSubjectRanks(ranks);
        }
      } catch (err) { console.log("[SubjectRanks] Error:", err); }

    } catch { setReportScores([]); }
    finally { setReportLoading(false); }
  }



  /* ================================================================ */
  /*  Print — dedicated window for perfect A4 single-page output       */
  /* ================================================================ */

  function handlePrint() {
    const printArea = document.getElementById("report-card-print-area");
    if (!printArea) return;

    // Clone the print area so we can modify it for print without affecting the screen view
    const cloned = printArea.cloneNode(true) as HTMLElement;

    // 1) Hide the screen-only watermark (single centered image)
    const screenWm = cloned.querySelector('[data-watermark-screen]');
    if (screenWm) (screenWm as HTMLElement).style.display = 'none';

    // 2) Show the print watermark overlay (8 tiled images across the page)
    const printWm = cloned.querySelector('.watermark-overlay');
    if (printWm) (printWm as HTMLElement).style.display = 'block';

    const htmlContent = cloned.innerHTML;
    const studentName = reportStudent?.fullname || "Student";
    const printWindow = window.open("", "_blank", "width=800,height=1000");
    if (!printWindow) { toast.error("Please allow pop-ups to print the report card"); return; }
    printWindow.document.write(buildPrintHTML(htmlContent, tenant?.primaryColor ?? null, studentName));
    printWindow.document.close();
    printWindow.focus();

    const images = printWindow.document.querySelectorAll("img");
    let imagesLoaded = 0;
    let printCalled = false;
    // Wait extra time for the auto-scale script + watermark images to finish
    const tryPrint = () => { if (printCalled) return; printCalled = true; printWindow.print(); };
    const checkAllLoaded = () => { imagesLoaded++; if (imagesLoaded >= images.length) setTimeout(tryPrint, 600); };
    if (images.length === 0) { setTimeout(tryPrint, 600); }
    else {
      images.forEach((img) => { if ((img as HTMLImageElement).complete) checkAllLoaded(); else { img.addEventListener("load", checkAllLoaded); img.addEventListener("error", checkAllLoaded); } });
      setTimeout(() => { if (!printCalled) tryPrint(); }, 5000);
    }
    printWindow.addEventListener("afterprint", () => printWindow.close());
  }
  /* ================================================================ */
  /*  Derived                                                          */
  /* ================================================================ */
  const visibleRecords = useMemo(() => {
    // Deduplicate by normalized fullname and filter out zero-score students
    const seen = new Map<string, StudentRecord>();
    for (const r of records) {
      if (r.subjectsTaken <= 0 || r.totalScore <= 0) continue;
      const key = r.fullname.trim().toUpperCase().replace(/\s+/g, " ");
      if (!seen.has(key)) {
        seen.set(key, r);
      }
    }
    return Array.from(seen.values());
  }, [records]);

  const caCount = schoolSettings.caCount || 1;

  /* Build dynamic CA column definitions based on caCount */
  const caColumns = useMemo(() => {
    const cols: { label: string; maxScore: number }[] = [];
    const maxes = [schoolSettings.ca1Max, schoolSettings.ca2Max, schoolSettings.ca3Max];
    for (let i = 0; i < caCount; i++) {
      const label = caCount === 1 ? "CA" : `CA${i + 1}`;
      cols.push({ label, maxScore: maxes[i] || 20 });
    }
    return cols;
  }, [caCount, schoolSettings]);

  /* ===== CUMULATIVE FLAGS ===== */
  const isSecondTerm = selectedTerm === "Second Term";
  const isThirdTerm = selectedTerm === "Third Term";
  const isCumulative = isSecondTerm || isThirdTerm;

  const prevTerms: number[] = isThirdTerm ? [1, 2] : isSecondTerm ? [1] : [];

  /* ===== CUMULATIVE META (for the shared sheet's cumulative columns) ===== */
  const termsUsedCount = cumulativeInfo?.maxAvailableTerms || (isThirdTerm ? 3 : isSecondTerm ? 2 : 1);

  /* ===== MISSING TERMS INFO ===== */
  const hasMissingTerms = cumulativeInfo ? cumulativeInfo.missingTerms.length > 0 : false;
  const missingTermLabels = cumulativeInfo
    ? cumulativeInfo.missingTerms.map((t) => (t === 1 ? "1st" : t === 2 ? "2nd" : "3rd"))
    : [];

  /* ================================================================ */
  /*  Render                                                           */
  /* ================================================================ */

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Student Results</h1>
        <p className="text-sm text-muted-foreground">View and manage student academic performance</p>
      </div>

      {/* ============ TERM CARDS ============ */}
      {!selectedTerm && (
        <div className="grid gap-6 sm:grid-cols-3">
          {TERM_CARDS.map((tc) => (
            <Card key={tc.term} className={`cursor-pointer border-2 transition-all hover:shadow-lg ${tc.accent}`} onClick={() => setSelectedTerm(tc.term)}>
              <CardContent className="p-0">
                <div className={`bg-gradient-to-br ${tc.gradient} p-6 text-center`}>
                  <Award className="mx-auto mb-2 h-10 w-10 text-white" />
                  <h3 className="text-lg font-bold text-white">{tc.term}</h3>
                </div>
                <div className="p-4 text-center"><p className="text-sm text-muted-foreground">Click to view results</p></div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* ============ FILTERS ============ */}
      {selectedTerm && (
        <Card>
          <CardContent className="p-6">
            <div className="flex flex-wrap items-end gap-4">
              <Button variant="ghost" size="sm" onClick={() => setSelectedTerm("")}><ArrowLeft className="mr-1 h-4 w-4" /> Back</Button>
              <div className="flex-1">
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label>Session</Label>
                    <Select value={selectedSession} onValueChange={setSelectedSession}>
                      <SelectTrigger className="w-full"><SelectValue placeholder="Select session" /></SelectTrigger>
                      <SelectContent>
                        {sessions.map((s) => (
                          <SelectItem key={s.id} value={`${s.sessionOne}/${s.sessionTwo}`}>
                            {s.sessionOne}/{s.sessionTwo}
                            {s.active === "Yes" && <Badge className="ml-2 bg-emerald-600" variant="default">Active</Badge>}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Class</Label>
                    <Select value={selectedClass} onValueChange={setSelectedClass}>
                      <SelectTrigger className="w-full"><SelectValue placeholder="Select class" /></SelectTrigger>
                      <SelectContent>{classes.map((c) => <SelectItem key={c.id} value={c.title}>{c.title}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Term</Label>
                    <div className="flex h-9 items-center rounded-md border bg-muted/50 px-3 text-sm font-medium">{selectedTerm}</div>
                  </div>
                </div>
              </div>
              <Button variant="outline" onClick={openRemarksDialog} disabled={computing} className="gap-2">
                <MessageSquareText className="mr-2 h-4 w-4" />
                Report Card Remarks
              </Button>
              <Button onClick={computeResults} disabled={computing}>
                {computing ? <Loader2Icon className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                Recompute
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ============ RESULTS TABLE ============ */}
      {selectedTerm && (
        <Card>
          <CardContent className="p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <TrendingUp className="h-5 w-5" /> Performance Summary
                <Badge variant="secondary">{visibleRecords.length} students</Badge>
              </h3>
            </div>
            {loading ? (
              <div className="flex items-center justify-center py-12"><Loader2Icon className="h-6 w-6 animate-spin text-muted-foreground" /></div>
            ) : visibleRecords.length === 0 ? (
              <div className="py-12 text-center">
                <Users className="mx-auto mb-3 h-10 w-10 text-muted-foreground/50" />
                <p className="text-sm text-muted-foreground">No results found. Ensure exam scores have been entered and computed.</p>
              </div>
            ) : (
              <div className="max-h-[480px] overflow-y-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50">
                      <TableHead className="w-10">#</TableHead>
                      <TableHead>Student Name</TableHead>
                      <TableHead className="text-center">Total Score</TableHead>
                      <TableHead className="text-center">Average</TableHead>
                      <TableHead className="text-center">Grade</TableHead>
                      <TableHead className="text-center">Position</TableHead>
                      <TableHead className="text-center">Passed</TableHead>
                      <TableHead className="text-center">Failed</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleRecords.map((rec, idx) => {
                      const og = overallGrade(rec.average);
                      return (
                        <TableRow key={rec.id}>
                          <TableCell className="text-muted-foreground">{idx + 1}</TableCell>
                          <TableCell className="font-medium">{rec.fullname}</TableCell>
                          <TableCell className="text-center font-semibold">{fmt2(rec.totalScore)}</TableCell>                          <TableCell className="text-center">{fmt2(rec.average)}</TableCell>
                          <TableCell className="text-center"><Badge className={`${og.color} text-white`} variant="default">{og.grade}</Badge></TableCell>
                          <TableCell className="text-center">
                            <div className="flex flex-col items-center gap-0.5">
                              <span className="font-semibold">Class: {rec.classPosition > 0 ? `${ordinal(rec.classPosition)}/${rec.totalStudents}` : "—"}</span>
                              <span className="text-xs text-muted-foreground">Overall: {rec.overallPosition > 0 ? `${ordinal(rec.overallPosition)}/${overallTotalStudents || rec.totalStudents} in school` : "—"}</span>                            </div>
                          </TableCell>
                          <TableCell className="text-center"><span className="flex items-center justify-center gap-1 text-emerald-600"><CheckCircle2 className="h-3.5 w-3.5" />{rec.subjectsPassed}</span></TableCell>
                          <TableCell className="text-center"><span className="flex items-center justify-center gap-1 text-red-600"><XCircle className="h-3.5 w-3.5" />{rec.subjectsFailed}</span></TableCell>
                          <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => openReportCard(rec)}><FileText className="mr-1 h-4 w-4" /> Report</Button></TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ============ REPORT CARD DIALOG ============ */}
      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent className="max-w-[96vw] max-h-[94vh] overflow-y-auto p-0 [&>button]:hidden">
          <DialogHeader className="sr-only"><DialogTitle>Report Card</DialogTitle></DialogHeader>
          <div className="sticky top-0 z-10 flex items-center justify-end gap-2 bg-white border-b px-4 py-2">
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)} className="gap-2"><Settings2 className="h-4 w-4" /> Display</Button>
            <Button variant="outline" size="sm" onClick={handlePrint} className="gap-2"><Printer className="h-4 w-4" /> Print Report</Button>
            <Button variant="destructive" size="sm" onClick={() => setReportOpen(false)} className="gap-2"><X className="h-4 w-4" /> Close</Button>
          </div>

          <div id="report-card-print-area" ref={printAreaRef} style={{ fontFamily: "'Segoe UI', Arial, sans-serif", color: "#000", background: "#fff", position: "relative" }}>
            {/* A46: ONE shared report card — the exact same sheet the student
                portal prints (src/components/results/report-card-sheet.tsx).
                Positions shown are the LIVE school-wide figures from
                /api/results (src/lib/live-results.ts). */}
            {reportLoading ? (
              <div className="flex items-center justify-center py-16"><Loader2Icon className="h-7 w-7 animate-spin text-muted-foreground" /></div>
            ) : reportStudent ? (
              <ReportCardSheet
                tenant={tenant}
                session={reportStudent.session}
                term={reportStudent.term}
                student={{
                  fullname: reportStudent.fullname,
                  regNo: studentData?.regNo,
                  gender: studentData?.gender,
                  department: studentData?.department,
                  klass: reportStudent.class,
                  photoUrl: studentData?.imageUrl,
                }}
                scores={reportScores.map((sc) => ({ ...sc, position: subjectRanks[sc.subject] ?? null }))}
                caCount={caCount}
                caLabels={caColumns.map((c) => c.label)}
                examLabel={schoolSettings.examLabel}
                totalMax={schoolSettings.totalMax}
                classPosition={reportStudent.classPosition}
                classTotal={reportStudent.totalStudents}
                overallPosition={reportStudent.overallPosition}
                overallTotal={overallTotalStudents}
                teacherRemark={teacherRemark}
                principalRemark={principalRemark}
                attendance={reportAttendance ? { present: reportAttendance.present, absent: reportAttendance.absent, late: reportAttendance.late, daysOpened: reportAttendance.daysOpened } : null}
                noSchoolDays={resumptionInfo?.noSchoolOpen || 0}
                nextTermBegins={resumptionInfo?.nextTerm || ""}
                signature={principalSignature}
                footerText={`Generated from ${tenant?.name || "School Management System"} · ${new Date().toLocaleDateString("en-NG", { year: "numeric", month: "long", day: "numeric" })}`}
                showWatermark
                visibility={visibility}
                cumulative={isCumulative ? {
                  isThirdTerm,
                  prevTerms,
                  hasMissingTerms,
                  missingTermLabels,
                  termsUsedCount,
                  data: cumulativeData,
                } : null}
              />
            ) : (
              <p className="py-8 text-center text-muted-foreground">No detailed scores available for this student.</p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ============ REPORT CARD REMARKS DIALOG ============ */}
      <Dialog open={remarksOpen} onOpenChange={setRemarksOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="pr-10">Report Card Remarks</DialogTitle>
          </DialogHeader>

          <p className="-mt-1 text-xs text-muted-foreground">
            {selectedSession} &middot; {selectedClass} &middot; {selectedTerm} &mdash; remarks saved here appear on the printed report card.
            The dropdown above each box lists your school remark bank (Settings &rarr; Remarks); you can also type freely in the box.
          </p>

          {/* Term info: dates power the attendance line on the printed sheet */}
          <div className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <CalendarDays className="h-4 w-4" />
              Term info &mdash; the two dates power the attendance line on the sheet
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="term-days">Days school opened</Label>
                <Input
                  id="term-days"
                  type="number"
                  min={0}
                  value={termDaysOpened}
                  onChange={(e) => setTermDaysOpened(e.target.value)}
                  placeholder="e.g. 95"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="term-open">Term opened (date)</Label>
                <Input
                  id="term-open"
                  type="date"
                  value={termOpenDate}
                  onChange={(e) => setTermOpenDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="term-next">Next term begins (date)</Label>
                <Input
                  id="term-next"
                  type="date"
                  value={termNextDate}
                  onChange={(e) => setTermNextDate(e.target.value)}
                />
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={saveTermInfo} disabled={termInfoSaving} className="gap-2">
              {termInfoSaving ? <Loader2Icon className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Save term info
            </Button>
          </div>

          <Tabs value={remarksTab} onValueChange={setRemarksTab}>
            <TabsList className="grid w-full max-w-md grid-cols-2">
              <TabsTrigger value="grid">Per student</TabsTrigger>
              <TabsTrigger value="merge">One message for all</TabsTrigger>
            </TabsList>

            {/* ---- TAB A: per-student grid ---- */}
            <TabsContent value="grid" className="mt-3">
              {remarksLoading ? (
                <div className="flex items-center justify-center py-10">
                  <Loader2Icon className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : remarksRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  No students found for this class.
                </p>
              ) : (
                <div className="max-h-[42vh] overflow-y-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/50">
                        <TableHead className="w-8">#</TableHead>
                        <TableHead className="min-w-[160px]">Student</TableHead>
                        <TableHead>Teacher&apos;s remark</TableHead>
                        <TableHead>Principal&apos;s comment</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {remarksRows.map((row, i) => (
                        <TableRow key={row.id}>
                          <TableCell className="text-xs text-muted-foreground">{i + 1}</TableCell>
                          <TableCell>
                            <div className="text-sm font-medium leading-tight">{row.fullname}</div>
                            {row.regNo && <div className="text-[11px] text-muted-foreground">{row.regNo}</div>}
                          </TableCell>
                          <TableCell>
                            <div className="space-y-1">
                              <Select
                                value={row.teacherRemark || undefined}
                                onValueChange={(v) => updateRemarksRow(row.id, "teacherRemark", v)}
                              >
                                <SelectTrigger className="h-8 overflow-hidden text-xs">
                                  <SelectValue placeholder="Pick from school remark list..." />
                                </SelectTrigger>
                                <SelectContent>
                                  {remarkOptionsFor("teacherRemark").length === 0 && (
                                    <SelectItem value="__none" disabled>
                                      No remarks in school list yet
                                    </SelectItem>
                                  )}
                                  {remarkOptionsFor("teacherRemark").map((opt, oi) => (
                                    <SelectItem key={oi} value={opt}>
                                      {opt}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <Textarea
                                rows={2}
                                className="min-w-[220px] text-sm"
                                value={row.teacherRemark}
                                onChange={(e) => updateRemarksRow(row.id, "teacherRemark", e.target.value)}
                                placeholder="...or type a custom remark"
                              />
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="space-y-1">
                              <Select
                                value={row.principalRemark || undefined}
                                onValueChange={(v) => updateRemarksRow(row.id, "principalRemark", v)}
                              >
                                <SelectTrigger className="h-8 overflow-hidden text-xs">
                                  <SelectValue placeholder="Pick from school comment list..." />
                                </SelectTrigger>
                                <SelectContent>
                                  {remarkOptionsFor("principalRemark").length === 0 && (
                                    <SelectItem value="__none" disabled>
                                      No comments in school list yet
                                    </SelectItem>
                                  )}
                                  {remarkOptionsFor("principalRemark").map((opt, oi) => (
                                    <SelectItem key={oi} value={opt}>
                                      {opt}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <Textarea
                                rows={2}
                                className="min-w-[220px] text-sm"
                                value={row.principalRemark}
                                onChange={(e) => updateRemarksRow(row.id, "principalRemark", e.target.value)}
                                placeholder="...or type a custom comment"
                              />
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>

            {/* ---- TAB B: mail-merge ---- */}
            <TabsContent value="merge" className="mt-3 space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Fill which remark</Label>
                  <Select value={mergeTarget} onValueChange={setMergeTarget}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="teacher">Teacher&apos;s remark</SelectItem>
                      <SelectItem value="principal">Principal&apos;s comment</SelectItem>
                      <SelectItem value="both">Both</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <label className="mt-7 flex items-center gap-2 text-sm">
                  <Checkbox checked={mergeOnlyEmpty} onCheckedChange={(v) => setMergeOnlyEmpty(v === true)} />
                  Only fill where the remark is empty
                </label>
              </div>
              <div className="space-y-1.5">
                <Label>
                  Your message &mdash; use {"{name}"} or {"{firstname}"}, it becomes each student&apos;s name
                </Label>
                <Textarea
                  rows={4}
                  value={mergeText}
                  onChange={(e) => setMergeText(e.target.value)}
                  placeholder="e.g. {firstname}, you worked hard this term. Keep it up and aim even higher next term."
                />
              </div>
              {remarksRows[0] && mergeText.trim() && (
                <div className="rounded-md border bg-muted/40 p-3 text-sm">
                  <span className="font-medium">Preview ({remarksRows[0].fullname}):</span>{" "}
                  {mergePreview(remarksRows[0].fullname, mergeText)}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                Applying fills the grid &mdash; nothing is saved until you press &quot;Save all remarks&quot; below.
              </p>
              <DialogFooter>
                <Button variant="outline" onClick={applyMailMerge} className="gap-2">
                  <Wand2 className="mr-2 h-4 w-4" />
                  Fill for all {remarksRows.length} students
                </Button>
              </DialogFooter>
            </TabsContent>
          </Tabs>

          {remarksRows.length > 0 && !remarksLoading && (
            <div className="flex items-center justify-between gap-3 border-t pt-3">
              <p className="text-xs text-muted-foreground">{remarksRows.length} student(s) in this class</p>
              <Button onClick={saveRemarksRows} disabled={remarksSaving} className="gap-2">
                {remarksSaving ? <Loader2Icon className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                Save all remarks
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ============ SETTINGS DIALOG ============ */}
      <ReportCardSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        tenantId={tenant?.id ?? null}
        visibility={visibility}
        onVisibilityChange={setVisibility}
      />
    </div>
  );
}