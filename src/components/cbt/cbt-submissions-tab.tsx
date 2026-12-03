// src/components/cbt/cbt-submissions-tab.tsx
// Submissions - pick an exam, view attempts + performance stats
// A28 - Grade Theory dialog: teachers mark the theory (typed) part manually.
// Scores can only be pushed to results AFTER every theory part is graded.
// A31 - Theory Paper Mode: on-paper exams get a Theory Scores quick grid
// (students x questions), a full-screen Projector view of the paper and a
// one-click master paper print. Zero grading-API changes - reuses A28.

"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  BarChart3, Loader2, Clock, CheckCircle2, Users, Trophy, TrendingUp, Target, UploadCloud, Download,
  PenLine, BookOpenCheck, Hourglass, Projector, Printer, LayoutGrid, X, Maximize2, Minimize2, BookOpen,
} from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { formatDateTime } from "@/components/cbt/cbt-view";
import { CbtExamPrint } from "@/components/cbt/cbt-exam-print";

interface AttemptRow {
  id: string;
  studentName: string;
  attemptNo: number;
  status: "IN_PROGRESS" | "SUBMITTED";
  startedAt: string;
  submittedAt: string | null;
  autoSubmitted: boolean;
  score: number;
  totalMarks: number;
  percentage: number;
  answeredCount: number;
  paperCount: number;
  // A28 - theory grading state
  theoryTotal: number;
  theoryPending: boolean;
  theoryAwarded: number | null;
}

interface GradeItem {
  questionId: string;
  no: number;
  type: string;
  text: string;
  image: string;
  passage?: string; // A39-4 - reading passage (comprehension), shown above the question
  marks: number;
  theory: boolean;
  selectedIndex: number;
  selectedOption: string;
  answerText: string;
  marksAwarded: number;
  graded: boolean;
  modelAnswer?: string;
}

interface AttemptDetail {
  exam: { id: string; title: string; subject: string; class: string };
  attempt: {
    id: string;
    studentName: string;
    attemptNo: number;
    status: string;
    score: number;
    totalMarks: number;
    theoryAwarded: number | null;
    submittedAt: string | null;
    autoSubmitted: boolean;
  };
  items: GradeItem[];
}

// A31 - Theory Scores quick grid (students x theory questions)
interface MatrixQuestion {
  questionId: string;
  no: number;
  marks: number;
  text: string;
}
interface MatrixRow {
  attemptId: string;
  studentName: string;
  attemptNo: number;
  paperIds: string[]; // theory question ids in THIS student's paper (pools can differ)
  cells: Record<string, string>; // current input per questionId
  baseline: Record<string, string>; // previously awarded marks (dirty detection)
}

// A31 - Projector: exam payload from GET /api/cbt/exams/[id] (same source as the print copy)
interface ProjectorQuestion {
  id: string;
  text: string;
  type: string;
  options: unknown;
  marks: number;
  image?: string;
  passage?: string; // A39-4 - reading passage (comprehension)
}
interface ProjectorExam {
  id: string;
  title: string;
  description: string;
  subject: string;
  class: string;
  session: string;
  term: string;
  durationMinutes: number;
  theoryMode?: string;
  tenant?: { name?: string } | null;
  questions: { question: ProjectorQuestion }[];
}

interface SubmissionsData {
  exam: {
    id: string; title: string; subject: string; class: string; session: string; term: string;
    status: string; durationMinutes: number; attemptsAllowed: number; assessmentType?: string;
    questionCount: number; questionPool: number; startsAt: string; endsAt: string;
    theoryMode?: string; // A31: "typed" | "on_paper"
  };
  stats: {
    attemptCount: number; distinctStudents: number; submittedCount: number; inProgressCount: number;
    avgScore: number; highestScore: number; lowestScore: number; passRate: number;
  };
  attempts: AttemptRow[];
}

function scoreBadge(pct: number): string {
  if (pct >= 70) return "bg-emerald-100 text-emerald-700 border-emerald-200";
  if (pct >= 50) return "bg-amber-100 text-amber-700 border-amber-200";
  if (pct > 0) return "bg-red-100 text-red-700 border-red-200";
  return "bg-slate-100 text-slate-600 border-slate-200";
}

export function SubmissionsTab({ examId, onExamChange }: { examId: string | null; onExamChange: (id: string | null) => void }) {
  const [exams, setExams] = useState<{ id: string; title: string; class: string; subject: string }[]>([]);
  const [data, setData] = useState<SubmissionsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [exporting, setExporting] = useState(false);

  // A28 - theory grading dialog
  const [gradeTarget, setGradeTarget] = useState<AttemptRow | null>(null);
  const [detail, setDetail] = useState<AttemptDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [grades, setGrades] = useState<Record<string, string>>({});
  const [savingGrades, setSavingGrades] = useState(false);

  // A31 - Theory Scores quick grid + Projector + master paper print
  const [matrixOpen, setMatrixOpen] = useState(false);
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [matrixQuestions, setMatrixQuestions] = useState<MatrixQuestion[]>([]);
  const [matrixRows, setMatrixRows] = useState<MatrixRow[]>([]);
  const [matrixSaving, setMatrixSaving] = useState(false);
  const [matrixProgress, setMatrixProgress] = useState("");
  const [projectorOpen, setProjectorOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  // A31 - theory section answered on paper (WAEC style) vs typed in the portal
  const theoryOnPaper = (data?.exam.theoryMode || "typed") === "on_paper";

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/cbt/exams");
        const json = await res.json();
        if (res.ok && json.success) {
          setExams(json.data.map((e: { id: string; title: string; class: string; subject: string }) => ({ id: e.id, title: e.title, class: e.class, subject: e.subject })));
        }
      } catch {
        /* picker stays empty; main view will show error toast elsewhere */
      }
    })();
  }, []);

  const loadSubmissions = useCallback(async (id: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/cbt/exams/${id}/submissions`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to load submissions");
      setData(json.data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load submissions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (examId) loadSubmissions(examId);
    else setData(null);
  }, [examId, loadSubmissions]);

  // -- A28 - theory grading -----------------------------
  const openGrader = async (attempt: AttemptRow) => {
    if (!examId) return;
    setGradeTarget(attempt);
    setDetail(null);
    setGrades({});
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/cbt/exams/${examId}/submissions/${attempt.id}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to load the attempt");
      const d: AttemptDetail = json.data;
      setDetail(d);
      // prefill with previously awarded marks
      const pre: Record<string, string> = {};
      for (const it of d.items) {
        if (it.theory) pre[it.questionId] = String(it.marksAwarded ?? 0);
      }
      setGrades(pre);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load the attempt");
      setGradeTarget(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const saveGrades = async () => {
    if (!examId || !gradeTarget || !detail) return;
    const theoryItems = detail.items.filter((i) => i.theory);
    const payload = theoryItems.map((i) => ({ questionId: i.questionId, marks: Number(grades[i.questionId] || 0) }));
    setSavingGrades(true);
    try {
      const res = await fetch(`/api/cbt/exams/${examId}/submissions/${gradeTarget.id}/grade`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grades: payload }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save grades");
      toast.success(json.message || "Theory graded");
      setGradeTarget(null);
      setDetail(null);
      loadSubmissions(examId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save grades");
    } finally {
      setSavingGrades(false);
    }
  };

  // A31 - open the Theory Scores quick grid: fetch every submitted attempt's
  // script, collect the UNION of theory questions (pools can differ per
  // student) and prefill each cell with the previously awarded marks.
  const openMatrix = async () => {
    if (!examId || !data) return;
    setMatrixOpen(true);
    setMatrixLoading(true);
    setMatrixQuestions([]);
    setMatrixRows([]);
    try {
      const gradable = data.attempts.filter((a) => a.status === "SUBMITTED" && a.theoryTotal > 0);
      if (gradable.length === 0) return; // dialog shows the empty note
      const details: AttemptDetail[] = await Promise.all(
        gradable.map(async (a) => {
          const res = await fetch(`/api/cbt/exams/${examId}/submissions/${a.id}`);
          const json = await res.json();
          if (!res.ok || !json.success) throw new Error(json.message || "Failed to load the attempts");
          return json.data as AttemptDetail;
        })
      );
      const qMap = new Map<string, MatrixQuestion>();
      for (const d of details) {
        for (const it of d.items) {
          if (it.theory) qMap.set(it.questionId, { questionId: it.questionId, no: it.no, marks: it.marks, text: it.text });
        }
      }
      setMatrixQuestions([...qMap.values()].sort((a, b) => a.no - b.no));
      setMatrixRows(
        details.map((d) => {
          const cells: Record<string, string> = {};
          const baseline: Record<string, string> = {};
          const paperIds: string[] = [];
          for (const it of d.items) {
            if (!it.theory) continue;
            paperIds.push(it.questionId);
            const v = String(it.marksAwarded ?? 0);
            cells[it.questionId] = v;
            baseline[it.questionId] = v;
          }
          return {
            attemptId: d.attempt.id,
            studentName: d.attempt.studentName,
            attemptNo: d.attempt.attemptNo,
            paperIds,
            cells,
            baseline,
          };
        })
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load the attempts");
      setMatrixOpen(false);
    } finally {
      setMatrixLoading(false);
    }
  };

  // A31 - save the grid: one grade POST per CHANGED row. The API requires every
  // theory question of that student's paper to be included, so we send the
  // row's full paper question set; empty cells count as zero marks.
  const saveMatrix = async () => {
    if (!examId || matrixRows.length === 0) return;
    const changed = matrixRows.filter((r) =>
      matrixQuestions.some((q) => r.paperIds.includes(q.questionId) && (r.cells[q.questionId] ?? "") !== (r.baseline[q.questionId] ?? ""))
    );
    if (changed.length === 0) {
      setMatrixOpen(false);
      return;
    }
    setMatrixSaving(true);
    setMatrixProgress(`Saving 1/${changed.length}...`);
    let lastMessage = "";
    try {
      let done = 0;
      for (const row of changed) {
        const payload = matrixQuestions
          .filter((q) => row.paperIds.includes(q.questionId))
          .map((q) => {
            const m = Number(row.cells[q.questionId]);
            return { questionId: q.questionId, marks: Number.isFinite(m) ? m : 0 };
          });
        const res = await fetch(`/api/cbt/exams/${examId}/submissions/${row.attemptId}/grade`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ grades: payload }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(`${row.studentName || "A student"}: ${json.message || "Failed to save grades"}`);
        }
        lastMessage = String(json.message || "");
        done += 1;
        setMatrixProgress(`Saving ${Math.min(done + 1, changed.length)}/${changed.length}...`);
      }
      toast.success(`Saved ${changed.length} student(s). ${lastMessage}`.trim());
      setMatrixOpen(false);
      loadSubmissions(examId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save grades");
      loadSubmissions(examId);
    } finally {
      setMatrixSaving(false);
      setMatrixProgress("");
    }
  };

  const pushScores = async () => {
    if (!examId) return;
    setPushing(true);
    try {
      const res = await fetch(`/api/cbt/exams/${examId}/push-scores`, { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to push scores");
      toast.success(json.message || "Scores pushed to results");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to push scores");
    } finally {
      setPushing(false);
    }
  };

  // Download the participants + scores list as CSV (opens directly in Excel)
  const exportCsv = async () => {
    if (!examId) return;
    setExporting(true);
    try {
      const res = await fetch(`/api/cbt/exams/${examId}/export`);
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.message || "Failed to export results");
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") || "";
      const filename = disposition.match(/filename="(.+)"/)?.[1] || "cbt-results.csv";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Results exported - check your downloads");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to export results");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Exam picker */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={examId || undefined} onValueChange={(v) => onExamChange(v)}>
          <SelectTrigger className="w-72"><SelectValue placeholder="Select an exam to view submissions" /></SelectTrigger>
          <SelectContent>
            {exams.map((e) => (
              <SelectItem key={e.id} value={e.id}>{e.title} - {e.class}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {loading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      </div>

      {!examId ? (
        <Card className="border shadow-sm">
          <CardContent className="flex flex-col items-center gap-2 py-16 text-center">
            <BarChart3 className="size-10 text-muted-foreground/40" />
            <p className="text-sm font-medium">No exam selected</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              Choose an exam above to see attempts, scores and performance summary.
            </p>
          </CardContent>
        </Card>
      ) : !data ? (
        <Card className="border shadow-sm"><CardContent className="py-16" /></Card>
      ) : (
        <>
          {/* Exam summary line + push scores */}
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="bg-muted/40">
              {data.exam.subject} | {data.exam.class} | {data.exam.session} | {data.exam.term}
            </Badge>
            {theoryOnPaper && (
              <Badge variant="outline" className="gap-1 border-violet-200 bg-violet-50 text-violet-700">
                <PenLine className="size-3" /> theory on paper
              </Badge>
            )}
            {data.exam.assessmentType ? (
              <Badge variant="outline" className="border-indigo-200 bg-indigo-50 text-indigo-700">
                linked to results - push manually
              </Badge>
            ) : (
              <Badge variant="outline" className="text-muted-foreground">not linked to results</Badge>
            )}
            <div className="ml-auto flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setProjectorOpen(true)}
                title="Show the paper full-screen on a projector or smartboard for the exam hall"
              >
                <Projector className="size-4" />
                Projector
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={matrixLoading || !data.attempts.some((a) => a.status === "SUBMITTED" && a.theoryTotal > 0)}
                onClick={openMatrix}
                title="Enter theory marks for every student in one grid (auto-sums each row)"
              >
                {matrixLoading ? <Loader2 className="size-4 animate-spin" /> : <LayoutGrid className="size-4" />}
                Theory scores
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPrintOpen(true)}
                title="Print the master question paper (one copy for the hall)"
              >
                <Printer className="size-4" />
                Print paper
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={exporting || data.stats.attemptCount === 0}
                onClick={exportCsv}
                title="Download the list of students who took this exam with their scores & percentages (opens in Excel)"
              >
                {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                Export
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pushing || data.stats.submittedCount === 0}
                onClick={pushScores}
                title="Write each student's best score into the results sheet (ExamScore)"
              >
                {pushing ? <Loader2 className="size-4 animate-spin" /> : <UploadCloud className="size-4" />}
                Push scores to Results
              </Button>
            </div>
          </div>

          {/* Stats */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: "Students Tested", value: data.stats.distinctStudents, hint: `${data.stats.attemptCount} attempts | ${data.stats.inProgressCount} in progress`, icon: Users, color: "text-indigo-600 bg-indigo-50" },
              { label: "Average Score", value: `${data.stats.avgScore}%`, hint: `${data.stats.submittedCount} submitted`, icon: TrendingUp, color: "text-sky-600 bg-sky-50" },
              { label: "Highest", value: `${data.stats.highestScore}%`, hint: `Lowest ${data.stats.lowestScore}%`, icon: Trophy, color: "text-amber-600 bg-amber-50" },
              { label: "Pass Rate (>=50%)", value: `${data.stats.passRate}%`, hint: data.exam.questionPool ? `${data.exam.questionPool} questions in pool` : "", icon: Target, color: "text-emerald-600 bg-emerald-50" },
            ].map((c) => (
              <Card key={c.label} className="border shadow-sm">
                <CardContent className="flex items-center gap-4 p-5">
                  <div className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${c.color}`}>
                    <c.icon className="size-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-2xl font-bold leading-tight">{c.value}</p>
                    <p className="truncate text-xs font-medium text-muted-foreground">{c.label}</p>
                    {c.hint && <p className="truncate text-[11px] text-muted-foreground/80">{c.hint}</p>}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Attempts table */}
          <Card className="border shadow-sm">
            <CardContent className="p-0">
              {data.attempts.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-14 text-center">
                  <Clock className="size-10 text-muted-foreground/40" />
                  <p className="text-sm font-medium">No attempts yet</p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    Once students start this exam, their attempts and scores appear here.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Student</TableHead>
                        <TableHead className="text-center">Attempt</TableHead>
                        <TableHead className="hidden md:table-cell">Started</TableHead>
                        <TableHead className="hidden md:table-cell">Submitted</TableHead>
                        <TableHead className="text-center">Answered</TableHead>
                        <TableHead className="text-center">Score</TableHead>
                        <TableHead className="text-right">%</TableHead>
                        <TableHead className="w-28 text-right">Theory</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.attempts.map((a) => (
                        <TableRow key={a.id}>
                          <TableCell>
                            <p className="text-sm font-medium">{a.studentName || "-"}</p>
                            {a.status === "IN_PROGRESS" ? (
                              <span className="inline-flex items-center gap-1 text-xs text-amber-600">
                                <Clock className="size-3" /> in progress
                              </span>
                            ) : a.autoSubmitted ? (
                              <span className="text-xs text-muted-foreground">auto-submitted (time up)</span>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-center text-sm">#{a.attemptNo}</TableCell>
                          <TableCell className="hidden text-xs md:table-cell">{formatDateTime(a.startedAt)}</TableCell>
                          <TableCell className="hidden text-xs md:table-cell">{a.submittedAt ? formatDateTime(a.submittedAt) : "-"}</TableCell>
                          <TableCell className="text-center text-sm">{a.answeredCount}/{a.paperCount}</TableCell>
                          <TableCell className="text-center text-sm">
                            {a.status === "SUBMITTED" ? `${a.score}/${a.totalMarks}` : "-"}
                            {a.theoryTotal > 0 && a.status === "SUBMITTED" && (
                              <p className="text-[10px] text-muted-foreground">theory {a.theoryPending ? "unmarked" : `${a.theoryAwarded ?? 0}/${a.theoryTotal}`}</p>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {a.status === "SUBMITTED" ? (
                              a.theoryPending ? (
                                <Badge variant="outline" className="bg-violet-50 text-violet-700">pending</Badge>
                              ) : (
                                <Badge variant="outline" className={scoreBadge(a.percentage)}>{a.percentage}%</Badge>
                              )
                            ) : (
                              <Badge variant="outline" className="bg-slate-100 text-slate-600">-</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {a.theoryTotal > 0 && a.status === "SUBMITTED" ? (
                              <Button
                                size="sm"
                                variant={a.theoryPending ? "default" : "outline"}
                                className={a.theoryPending ? "h-7 gap-1 bg-violet-600 text-xs hover:bg-violet-700" : "h-7 gap-1 text-xs"}
                                onClick={() => openGrader(a)}
                              >
                                <PenLine className="size-3" />
                                {a.theoryPending ? "Grade" : "Re-grade"}
                              </Button>
                            ) : (
                              <span className="text-xs text-muted-foreground">-</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* A28 - Grade Theory dialog */}
      <Dialog open={!!gradeTarget} onOpenChange={(open) => { if (!open && !savingGrades) { setGradeTarget(null); setDetail(null); } }}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BookOpenCheck className="size-4 text-violet-600" /> Grade theory - {gradeTarget?.studentName}
            </DialogTitle>
            <DialogDescription>
              {theoryOnPaper
                ? "Students wrote their answers on paper. Compare each answer sheet against the marking guide, then award marks. The exam cannot be pushed to results until every theory part is graded."
                : "Read each student answer against the marking guide, then award marks. The exam cannot be pushed to results until every theory part is graded."}
            </DialogDescription>
          </DialogHeader>

          {detailLoading ? (
            <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading the script...
            </div>
          ) : detail ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
                <Badge variant="outline">Attempt #{detail.attempt.attemptNo}</Badge>
                <span>Objectives so far: <strong>{detail.attempt.score}/{detail.attempt.totalMarks}</strong></span>
                {detail.attempt.theoryAwarded !== null && (
                  <span className="text-violet-700">- previously awarded theory: {detail.attempt.theoryAwarded}</span>
                )}
                {detail.attempt.autoSubmitted && <Badge variant="outline" className="bg-amber-50 text-amber-700">auto-submitted</Badge>}
              </div>

              {detail.items.filter((i) => i.theory).length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No theory questions in this paper.</p>
              ) : (
                detail.items.filter((i) => i.theory).map((it) => (
                  <div key={it.questionId} className="space-y-2.5 rounded-xl border p-4">
                    {/* A39-4 - the passage, so the teacher grades the answer in context */}
                    {it.passage && (
                      <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-3">
                        <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-sky-700">
                          <BookOpen className="size-3" /> Passage
                        </p>
                        <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-sky-950">{it.passage}</p>
                      </div>
                    )}
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-medium leading-relaxed">
                        <span className="mr-1 font-bold">Q{it.no}.</span>
                        {it.text}
                      </p>
                      <Badge variant="outline" className="shrink-0 bg-violet-50 text-violet-700">{it.marks} marks</Badge>
                    </div>

                    {it.image && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={it.image} alt="Question diagram" className="max-h-40 rounded border bg-white p-1" />
                    )}

                    {theoryOnPaper ? (
                      <div className="rounded-lg border border-violet-200 bg-violet-50 p-3">
                        <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-violet-700">
                          <PenLine className="size-3" /> Answered on paper
                        </p>
                        <p className="mt-1 text-sm leading-relaxed text-violet-900">
                          No typed answer - read this question on the student's physical answer sheet and award marks here.
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-lg border bg-white p-3">
                        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Student's answer</p>
                        <p className="whitespace-pre-wrap text-sm leading-relaxed">
                          {it.answerText || <span className="italic text-muted-foreground">(no answer given)</span>}
                        </p>
                      </div>
                    )}

                    {it.modelAnswer && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                        <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                          <CheckCircle2 className="size-3" /> Marking guide / expected answer
                        </p>
                        <p className="whitespace-pre-wrap text-sm leading-relaxed text-emerald-900">{it.modelAnswer}</p>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <Label className="text-xs font-medium">Award:</Label>
                      <Input
                        type="number"
                        min={0}
                        max={it.marks}
                        step="0.5"
                        value={grades[it.questionId] ?? "0"}
                        onChange={(e) => {
                          const v = e.target.value;
                          const n = Number(v);
                          setGrades((g) => ({ ...g, [it.questionId]: v === "" ? "" : String(Math.max(0, Math.min(it.marks, n))) }));
                        }}
                        className="h-8 w-20"
                      />
                      <span className="text-xs text-muted-foreground">/ {it.marks} marks</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => { setGradeTarget(null); setDetail(null); }} disabled={savingGrades}>
              Cancel
            </Button>
            <Button
              onClick={saveGrades}
              disabled={savingGrades || detailLoading || !detail || detail.items.filter((i) => i.theory).length === 0}
              className="bg-violet-600 hover:bg-violet-700"
            >
              {savingGrades && <Loader2 className="size-4 animate-spin" />}
              Save theory grades
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* A31 - Theory Scores quick grid (students x theory questions) */}
      <Dialog open={matrixOpen} onOpenChange={(open) => { if (!open && !matrixSaving) setMatrixOpen(false); }}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LayoutGrid className="size-4 text-violet-600" /> Theory scores{data?.exam.subject ? ` - ${data.exam.subject}` : ""}
            </DialogTitle>
            <DialogDescription>
              {theoryOnPaper
                ? "Fast entry for answer-sheet marking: one row per student, one cell per question. Every question in the student's paper must be filled - empty cells count as zero."
                : "One row per student, one cell per theory question. Every question must be filled - empty cells count as zero."}
            </DialogDescription>
          </DialogHeader>

          {matrixLoading ? (
            <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading the scripts...
            </div>
          ) : matrixQuestions.length === 0 || matrixRows.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No submitted attempts with theory questions yet.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="sticky left-0 z-10 bg-background">Student</TableHead>
                    {matrixQuestions.map((q) => (
                      <TableHead key={q.questionId} className="min-w-[5rem] text-center" title={q.text}>
                        Q{q.no} <span className="text-[10px] font-normal text-muted-foreground">({q.marks}m)</span>
                      </TableHead>
                    ))}
                    <TableHead className="text-center">Sum</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {matrixRows.map((row) => {
                    const rowMax = matrixQuestions.filter((q) => row.paperIds.includes(q.questionId)).reduce((s, q) => s + q.marks, 0);
                    const rowSum = matrixQuestions.reduce((s, q) => (row.paperIds.includes(q.questionId) ? s + (Number(row.cells[q.questionId]) || 0) : s), 0);
                    const dirty = matrixQuestions.some((q) => row.paperIds.includes(q.questionId) && (row.cells[q.questionId] ?? "") !== (row.baseline[q.questionId] ?? ""));
                    return (
                      <TableRow key={row.attemptId} className={dirty ? "bg-violet-50/60" : undefined}>
                        <TableCell className="sticky left-0 z-10 bg-background">
                          <p className="text-sm font-medium">{row.studentName || "-"}</p>
                          <p className="text-[10px] text-muted-foreground">attempt #{row.attemptNo}{dirty ? " - unsaved" : ""}</p>
                        </TableCell>
                        {matrixQuestions.map((q) => {
                          const inPaper = row.paperIds.includes(q.questionId);
                          return (
                            <TableCell key={q.questionId} className="text-center">
                              {inPaper ? (
                                <Input
                                  type="number"
                                  inputMode="decimal"
                                  min={0}
                                  max={q.marks}
                                  step="0.5"
                                  value={row.cells[q.questionId] ?? ""}
                                  disabled={matrixSaving}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    const n = Number(v);
                                    setMatrixRows((rs) =>
                                      rs.map((r) => {
                                        if (r.attemptId !== row.attemptId) return r;
                                        const clamped = v === "" ? "" : String(Math.max(0, Math.min(q.marks, Number.isFinite(n) ? n : 0)));
                                        return { ...r, cells: { ...r.cells, [q.questionId]: clamped } };
                                      })
                                    );
                                  }}
                                  className="mx-auto h-8 w-16 text-center"
                                />
                              ) : (
                                <span className="text-xs text-muted-foreground/50">-</span>
                              )}
                            </TableCell>
                          );
                        })}
                        <TableCell className="text-center text-sm font-semibold">
                          {rowSum}/{rowMax}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          <DialogFooter>
            {matrixProgress ? (
              <span className="mr-auto flex items-center gap-1.5 text-xs font-medium text-violet-700">
                <Loader2 className="size-3 animate-spin" /> {matrixProgress}
              </span>
            ) : (
              <span className="mr-auto text-[11px] text-muted-foreground">
                {theoryOnPaper ? "Marks come from the physical answer sheets - the system only sums them up." : "Leave a cell at 0 to award no marks."}
              </span>
            )}
            <Button variant="outline" onClick={() => setMatrixOpen(false)} disabled={matrixSaving}>
              Close
            </Button>
            <Button
              onClick={saveMatrix}
              disabled={matrixSaving || matrixLoading || matrixQuestions.length === 0 || matrixRows.length === 0}
              className="bg-violet-600 hover:bg-violet-700"
            >
              {matrixSaving && <Loader2 className="size-4 animate-spin" />}
              Save theory grades
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* A31 - Projector: full-screen paper for the exam hall */}
      {projectorOpen && examId && (
        <ProjectorOverlay examId={examId} onClose={() => setProjectorOpen(false)} />
      )}

      {/* A31 - master paper print (same review copy as the Exams tab) */}
      {printOpen && examId && (
        <CbtExamPrint examId={examId} onClose={() => setPrintOpen(false)} />
      )}
    </div>
  );
}

// A31 - full-screen Projector view of the exam paper for the exam hall.
// Mirrors what students see in the runner: Section A objectives (answered on
// the computer) and Section B theory (on-paper exams: write on the answer
// sheet). Answers are NEVER rendered here. Esc closes, F toggles fullscreen.
const PROJ_LETTERS = ["A", "B", "C", "D", "E", "F"];

function projOptionsOf(q: ProjectorQuestion): string[] {
  return Array.isArray(q.options) ? q.options.map((o) => String(o)) : [];
}

export function ProjectorOverlay({ examId, onClose }: { examId: string; onClose: () => void }) {
  const [data, setData] = useState<ProjectorExam | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [view, setView] = useState<"all" | "a" | "b">("all");
  const [isFull, setIsFull] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  const toggleFull = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/cbt/exams/${examId}`);
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || "Failed to load the exam");
        if (alive) setData(json.data as ProjectorExam);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load the exam");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key.toLowerCase() === "f") toggleFull();
    };
    const onFs = () => setIsFull(!!document.fullscreenElement);
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      alive = false;
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFs);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId, onClose]);

  const all = (data?.questions ?? []).map((l) => l?.question).filter((q): q is ProjectorQuestion => !!q && typeof q.text === "string");
  const objectives = all.filter((q) => ["MCQ", "TRUE_FALSE"].includes((q.type || "").toUpperCase()));
  const theories = all.filter((q) => (q.type || "").toUpperCase() === "THEORY");
  const onPaper = (data?.theoryMode || "typed") === "on_paper";
  const showA = view !== "b";
  const showB = view !== "a";
  // A39-4 - each unique passage shows once, above its first question (all views)
  const seenPassages = new Set<string>();

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[90] overflow-y-auto bg-white text-slate-900">
      {/* Floating controls - hidden while printing, kept simple on purpose */}
      <div className="fixed right-4 top-4 z-10 flex items-center gap-2 rounded-xl border bg-white/95 px-3 py-2 shadow-lg">
        <div className="mr-1 flex overflow-hidden rounded-lg border">
          {(["all", "a", "b"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={`px-2.5 py-1 text-xs font-semibold ${view === v ? "bg-slate-900 text-white" : "bg-white text-slate-600 hover:bg-slate-100"}`}
            >
              {v === "all" ? "All" : v === "a" ? "Section A" : "Section B"}
            </button>
          ))}
        </div>
        <Button size="sm" variant="outline" onClick={toggleFull} title="Fullscreen (F)">
          {isFull ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          {isFull ? "Exit fullscreen" : "Fullscreen"}
        </Button>
        <Button size="sm" variant="outline" onClick={onClose} title="Close (Esc)">
          <X className="size-4" /> Close
        </Button>
      </div>

      <div className="mx-auto max-w-5xl px-8 py-16">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-32 text-lg text-slate-500">
            <Loader2 className="size-6 animate-spin" /> Preparing the paper...
          </div>
        ) : error ? (
          <div className="py-32 text-center text-lg text-red-600">{error}</div>
        ) : (
          <>
            {/* Paper header - mirrors the student runner paper style */}
            <div className="border-b-4 border-slate-900 pb-6 text-center">
              <p className="text-3xl font-bold uppercase tracking-wide">{data?.tenant?.name || "School"}</p>
              <p className="mt-2 text-lg font-semibold uppercase">
                {[data?.subject, data?.term, data?.session ? `${data.session} Session` : ""].filter(Boolean).join(" | ")}
              </p>
              <h1 className="mt-1 text-2xl font-bold uppercase sm:text-3xl">{data?.title}</h1>
              <p className="mt-2 text-base font-semibold">Time allowed: {data?.durationMinutes ?? 0} minutes</p>
            </div>

            {/* Instructions - same fallback rules as the student runner Section B */}
            {onPaper && (
              <div className="mt-6 rounded-md border-2 border-dashed bg-slate-50 p-5">
                <p className="text-sm font-bold uppercase tracking-wide">Instructions</p>
                <p className="mt-1 whitespace-pre-line text-base leading-relaxed">
                  {data?.description?.trim()
                    ? data.description
                    : "1. Write your name, class and the exam title on the answer sheet given to you.\n"
                      + "2. Read each question carefully before writing your answer.\n"
                      + "3. Write your answers in ink on the answer sheet - do NOT type them into the system.\n"
                      + "4. The marks for each question (or part) are shown in brackets."}
                </p>
              </div>
            )}

            {showA && objectives.length > 0 && (
              <section className="mt-8">
                <p className="text-xl font-bold uppercase tracking-wide">Section A - Objectives</p>
                <p className="mt-1 text-base text-slate-600">Answer these on the computer in the portal.</p>
                <ol className="mt-5 space-y-6">
                  {objectives.map((q, qi) => {
                    const opts = projOptionsOf(q);
                    const isTF = (q.type || "").toUpperCase() === "TRUE_FALSE";
                    const passage = q.passage || "";
                    const showPassage = passage !== "" && !seenPassages.has(passage);
                    if (showPassage) seenPassages.add(passage);
                    return (
                      <li key={q.id}>
                        {showPassage && (
                          <div className="mb-3 rounded-lg border-2 border-slate-300 bg-slate-50 p-4">
                            <p className="text-sm font-bold uppercase tracking-widest text-slate-600">Passage</p>
                            <p className="mt-2 whitespace-pre-line text-lg leading-relaxed">{passage}</p>
                          </div>
                        )}
                        <p className="whitespace-pre-line text-lg font-medium leading-relaxed">
                          <span className="font-bold">{qi + 1}. </span>
                          {q.text}
                          <span className="ml-2 text-base font-semibold text-slate-500">[{q.marks} mark{q.marks > 1 ? "s" : ""}]</span>
                          {isTF && <span className="ml-2 text-sm uppercase text-slate-400">[True/False]</span>}
                        </p>
                        {q.image && (
                          <div className="mt-2 flex justify-center">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={q.image} alt={`Question ${qi + 1} illustration`} className="max-h-72 max-w-full rounded border object-contain" />
                          </div>
                        )}
                        <div className="mt-2 grid gap-x-10 gap-y-2 pl-6 sm:grid-cols-2">
                          {opts.map((opt, oi) => (
                            <p key={oi} className="text-lg leading-snug">
                              <span className="font-semibold">{PROJ_LETTERS[oi] || String(oi + 1)}. </span>
                              <span className="whitespace-pre-line">{opt}</span>
                            </p>
                          ))}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}

            {showB && theories.length > 0 && (
              <section className="mt-12 border-t-4 border-slate-900 pt-8">
                <p className="text-xl font-bold uppercase tracking-wide">Section B - Theory</p>
                <p className="mt-1 text-base text-slate-600">
                  {onPaper
                    ? "Write your answers in ink on the answer sheet given to you - do NOT type them into the system."
                    : "Type your answers in the portal."}
                </p>
                <ol className="mt-5 space-y-8">
                  {theories.map((q, qi) => (
                    <li key={q.id}>
                      {(() => {
                        const passage = q.passage || "";
                        const showPassage = passage !== "" && !seenPassages.has(passage);
                        if (showPassage) seenPassages.add(passage);
                        return showPassage ? (
                          <div className="mb-3 rounded-lg border-2 border-slate-300 bg-slate-50 p-4">
                            <p className="text-sm font-bold uppercase tracking-widest text-slate-600">Passage</p>
                            <p className="mt-2 whitespace-pre-line text-lg leading-relaxed">{passage}</p>
                          </div>
                        ) : null;
                      })()}
                      <p className="whitespace-pre-line text-lg font-medium leading-relaxed">
                        <span className="font-bold">{qi + 1}. </span>
                        {q.text}
                        <span className="ml-2 text-base font-semibold text-slate-500">[{q.marks} mark{q.marks > 1 ? "s" : ""}]</span>
                      </p>
                      {q.image && (
                        <div className="mt-2 flex justify-center">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={q.image} alt={`Question ${qi + 1} diagram`} className="max-h-72 max-w-full rounded border object-contain" />
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {(objectives.length > 0 || theories.length > 0) && (
              <p className="mt-10 border-t pt-4 text-center text-base text-slate-600">
                {onPaper && theories.length > 0
                  ? "End of Section B - write all your answers on the answer sheet. Your teacher will mark it after the exam."
                  : "End of paper."}
              </p>
            )}
            {objectives.length === 0 && theories.length === 0 && (
              <p className="py-20 text-center text-lg text-slate-500">This exam has no questions yet.</p>
            )}
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
