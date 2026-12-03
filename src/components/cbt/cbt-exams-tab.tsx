// src/components/cbt/cbt-exams-tab.tsx
// Exams - list, create/edit (details + question picker + settings), publish/unpublish, delete
// A31 - Theory Paper Mode: the create/edit form picks how THEORY questions are answered
//   (typed on the system vs read-only on-screen paper + physical answer sheets), and the
//   exam list flags on-paper exams so invigilators know to hand out answer sheets.
// A35 - question picker: Subject AND Class filters (class filter also shows
//   questions tagged "any class") + a "Check all" button for the listed questions.

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Plus, Pencil, Trash2, Rocket, Ban, Loader2, FileText, BarChart3, Eye, EyeOff, ChevronLeft, ChevronRight, Check, Info, Printer, Keyboard, PenLine, ListChecks, CalendarClock,
} from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useAppStore } from "@/store/index";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { examStatusMeta, formatDateTime, type SessionOption } from "@/components/cbt/cbt-view";
import type { CbtQuestionRow } from "@/components/cbt/cbt-questions-tab";
import { CbtExamPrint } from "@/components/cbt/cbt-exam-print";
import { CbtSittingsDialog } from "@/components/cbt/cbt-sittings";

export interface CbtExamRow {
  id: string;
  title: string;
  description: string;
  subject: string;
  class: string;
  session: string;
  term: string;
  assessmentType: string;
  durationMinutes: number;
  questionCount: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  attemptsAllowed: number;
  showResultToStudent: boolean;
  theoryMode: string; // A31: "typed" | "on_paper"
  releaseMode: string; // A39-1: "CLASS" | "INDIVIDUAL"
  startsAt: string;
  endsAt: string;
  status: "DRAFT" | "PUBLISHED" | "CLOSED";
  createdByName: string;
  _count?: { questions: number; attempts: number };
}

const TERM_OPTIONS = ["First Term", "Second Term", "Third Term"];

/** A31 - human label for a question type (bank picker rows) */
function typeLabel(t: string): string {
  if (t === "MCQ") return "MCQ";
  if (t === "TRUE_FALSE") return "True/False";
  if (t === "THEORY") return "Theory";
  return t;
}

interface AssessmentOption {
  key: "CA1" | "CA2" | "CA3" | "EXAM";
  label: string;
  max: number;
}

interface ExamForm {
  title: string;
  description: string;
  subject: string;
  class: string;
  session: string;
  term: string;
  assessmentType: string; // "" = practice (not recorded in results)
  durationMinutes: number;
  questionCount: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  attemptsAllowed: number;
  showResultToStudent: boolean; // students see their score after submission (staff toggle)
  theoryMode: string; // A31: "typed" = theory answers typed in the portal | "on_paper" = Section B shown read-only, answers written on physical answer sheets
  startsAt: string; // datetime-local value
  endsAt: string;
  questionIds: string[];
}

function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultForm(sessions: SessionOption[]): ExamForm {
  const activeLabel = sessions.find((s) => s.label)?.label || "";
  const now = new Date();
  const start = new Date(now.getTime() + 60 * 60 * 1000);
  const end = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  return {
    title: "", description: "", subject: "", class: "",
    session: activeLabel, term: TERM_OPTIONS[0],
    assessmentType: "CA1", // default: first CA - teacher can switch (or pick "Not linked" for practice)
    durationMinutes: 45, questionCount: 0,
    shuffleQuestions: true, shuffleOptions: false, attemptsAllowed: 1,
    showResultToStudent: false, // scores stay hidden until the school releases them
    theoryMode: "typed", // A31 - safe default: current behaviour
    startsAt: toLocalInputValue(start), endsAt: toLocalInputValue(end),
    questionIds: [],
  };
}

export function ExamsTab({
  subjects, classes, sessions, onDeleted, onViewSubmissions,
}: {
  subjects: string[];
  classes: string[];
  sessions: SessionOption[];
  onDeleted: () => void;
  onViewSubmissions: (examId: string) => void;
}) {
  const [exams, setExams] = useState<CbtExamRow[]>([]);
  const [loading, setLoading] = useState(true);
  // A26 - subject-scope notice from the API (teachers see only their subjects' exams)
  const [filterNote, setFilterNote] = useState("");
  // A40 - the same component renders in the TEACHER portal (?p=teacher-cbt).
  // There the delete-exam button is always hidden (no accidental deletions);
  // question-bank deletion is untouched and stays available in both portals.
  const isTeacherPortal = useAppStore((s) => s.currentPage) === "teacher-cbt";

  // assessment options from School Settings (CA Assessment settings)
  const [assessmentOptions, setAssessmentOptions] = useState<AssessmentOption[]>([]);

  // filters
  const [fSession, setFSession] = useState("all");
  const [fTerm, setFTerm] = useState("all");
  const [fClass, setFClass] = useState("all");
  const [fStatus, setFStatus] = useState("all");

  // create/edit dialog
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Exams with submissions open in limited mode: only the attempts limit and
  // result visibility stay editable - the paper/timing must never change mid-exam.
  const [limitedEdit, setLimitedEdit] = useState(false);
  const [form, setForm] = useState<ExamForm>(() => defaultForm(sessions));
  const [titleEdited, setTitleEdited] = useState(false); // stops auto-titling once the teacher types a custom title
  const [step, setStep] = useState<1 | 2>(1);
  const [saving, setSaving] = useState(false);

  // question picker (step 2)
  const [bankQuestions, setBankQuestions] = useState<CbtQuestionRow[]>([]);
  const [bankLoading, setBankLoading] = useState(false);
  const [bankSubject, setBankSubject] = useState("all");
  const [bankClass, setBankClass] = useState("all"); // A35 - class filter in the picker
  const [bankSearch, setBankSearch] = useState("");

  const [deleteTarget, setDeleteTarget] = useState<CbtExamRow | null>(null);
  // A27 - printable review copy (question paper + optional answer key)
  const [printExam, setPrintExam] = useState<CbtExamRow | null>(null);
  // A39-1 - individual release dialog (per-student sittings)
  const [sittingsExam, setSittingsExam] = useState<CbtExamRow | null>(null);

  const loadExams = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (fSession !== "all") params.set("session", fSession);
      if (fTerm !== "all") params.set("term", fTerm);
      if (fClass !== "all") params.set("class", fClass);
      if (fStatus !== "all") params.set("status", fStatus);
      const res = await fetch(`/api/cbt/exams?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to load exams");
      setExams(json.data);
      setFilterNote(typeof json.filterNote === "string" ? json.filterNote : "");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load exams");
    } finally {
      setLoading(false);
    }
  }, [fSession, fTerm, fClass, fStatus]);

  useEffect(() => { loadExams(); }, [loadExams]);

  // Load the school's CA Assessment settings -> build the assessment-type dropdown
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/settings?type=school-settings");
        if (!res.ok) return;
        const s = await res.json();
        if (!s || typeof s !== "object") return;
        const opts: AssessmentOption[] = [
          { key: "CA1", label: s.ca1Label || "1st CA", max: Number(s.ca1Max) || 15 },
          { key: "CA2", label: s.ca2Label || "2nd CA", max: Number(s.ca2Max) || 15 },
        ];
        if (Number(s.caCount) >= 3) {
          opts.push({ key: "CA3", label: s.ca3Label || "3rd CA", max: Number(s.ca3Max) || 10 });
        }
        opts.push({ key: "EXAM", label: s.examLabel || "Exam", max: Number(s.examMax) || 60 });
        setAssessmentOptions(opts);
      } catch {
        // dropdown stays empty; backend still validates against settings
      }
    })();
  }, []);

  const labelFor = (key: string) => assessmentOptions.find((o) => o.key === key)?.label || "";

  const openCreate = () => {
    setForm(defaultForm(sessions));
    setEditingId(null);
    setLimitedEdit(false);
    setTitleEdited(false);
    setStep(1);
    setDialogOpen(true);
  };

  const openEdit = async (exam: CbtExamRow) => {
    try {
      const res = await fetch(`/api/cbt/exams/${exam.id}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to load exam");
      const d = json.data;
      setForm({
        title: d.title,
        description: d.description || "",
        subject: d.subject,
        class: d.class,
        session: d.session,
        term: d.term,
        assessmentType: d.assessmentType || "",
        durationMinutes: d.durationMinutes,
        questionCount: d.questionCount,
        shuffleQuestions: d.shuffleQuestions,
        shuffleOptions: d.shuffleOptions,
        attemptsAllowed: d.attemptsAllowed,
        showResultToStudent: !!d.showResultToStudent,
        theoryMode: d.theoryMode === "on_paper" ? "on_paper" : "typed", // A31
        startsAt: toLocalInputValue(new Date(d.startsAt)),
        endsAt: toLocalInputValue(new Date(d.endsAt)),
        questionIds: d.questions.map((q: { question: { id: string } }) => q.question.id),
      });
      setEditingId(d.id);
      setLimitedEdit((d._count?.attempts ?? 0) > 0);
      setTitleEdited(true); // keep the saved title untouched
      setStep(1);
      setDialogOpen(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load exam");
    }
  };

  const loadBank = useCallback(async (subject: string, klass: string = "all") => {
    setBankLoading(true);
    try {
      const params = new URLSearchParams();
      if (subject !== "all") params.set("subject", subject);
      if (klass !== "all") {
        // A35 - class filter also includes questions tagged "any class" (empty class)
        params.set("class", klass);
        params.set("classIncludeAny", "1");
      }
      const res = await fetch(`/api/cbt/questions?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to load question bank");
      setBankQuestions(json.data.questions);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load question bank");
    } finally {
      setBankLoading(false);
    }
  }, []);

  const goStep2 = async () => {
    if (!form.title.trim()) { toast.error("Enter the exam title"); return; }
    if (!form.subject) { toast.error("Select the subject"); return; }
    if (!form.class) { toast.error("Select the class"); return; }
    if (!form.session) { toast.error("Select the session"); return; }
    setStep(2);
    setBankSubject(form.subject); // keep the filter label in sync with the list we load
    setBankClass("all"); // A35 - reset the class filter each time the picker opens
    setBankSearch("");
    await loadBank(form.subject);
  };

  // Auto-title: "<Subject> - <Assessment label>" so teachers don't have to type it.
  // Stops as soon as the teacher edits the title manually.
  const changeSubject = (v: string) => {
    setForm((f) => {
      if (titleEdited) return { ...f, subject: v };
      const label = labelFor(f.assessmentType);
      if (!label) return { ...f, subject: v };
      return { ...f, subject: v, title: v ? `${v} - ${label}` : label };
    });
  };

  const changeAssessment = (v: string) => {
    setForm((f) => {
      if (titleEdited) return { ...f, assessmentType: v };
      const label = labelFor(v);
      if (!label) return { ...f, assessmentType: v };
      return { ...f, assessmentType: v, title: f.subject ? `${f.subject} - ${label}` : label };
    });
  };

  const toggleQuestion = (id: string) => {
    setForm((f) => ({
      ...f,
      questionIds: f.questionIds.includes(id)
        ? f.questionIds.filter((q) => q !== id)
        : [...f.questionIds, id],
    }));
  };

  const selectedPool = useMemo(() => form.questionIds.length, [form.questionIds]);

  // Client-side quick search inside the Step-2 bank list
  const visibleBank = useMemo(() => {
    const q = bankSearch.trim().toLowerCase();
    if (!q) return bankQuestions;
    return bankQuestions.filter((x) => x.text.toLowerCase().includes(q));
  }, [bankQuestions, bankSearch]);

  // A35 - tick every question currently listed (respects subject/class/search
  // filters); questions already selected are kept.
  const checkAllVisible = () => {
    setForm((f) => ({
      ...f,
      questionIds: Array.from(new Set([...f.questionIds, ...visibleBank.map((q) => q.id)])),
    }));
  };

  const handleSubmit = async (publish: boolean) => {
    if (selectedPool < 1) { toast.error("Select at least one question"); return; }
    setSaving(true);
    try {
      const payload = {
        ...form,
        startsAt: new Date(form.startsAt).toISOString(),
        endsAt: new Date(form.endsAt).toISOString(),
        status: publish ? "PUBLISHED" : "DRAFT",
      };
      const res = editingId
        ? await fetch(`/api/cbt/exams/${editingId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
        : await fetch("/api/cbt/exams", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save exam");
      toast.success(json.message || "Saved");
      setDialogOpen(false);
      loadExams();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save exam");
    } finally {
      setSaving(false);
    }
  };

  // Limited save: exams with submissions can still retune attempts + result visibility.
  // Sends ONLY the settings fields so the backend settings-only branch accepts it.
  const saveSettingsOnly = async () => {
    if (!editingId) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/cbt/exams/${editingId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attemptsAllowed: form.attemptsAllowed,
          showResultToStudent: form.showResultToStudent,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save");
      toast.success("Exam settings updated");
      setDialogOpen(false);
      loadExams();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (exam: CbtExamRow) => {
    const next = exam.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED";
    try {
      const res = await fetch(`/api/cbt/exams/${exam.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to update");
      toast.success(next === "PUBLISHED" ? "Exam published - students can now see it" : "Exam unpublished");
      loadExams();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to update");
    }
  };

  const closeExam = async (exam: CbtExamRow) => {
    try {
      const res = await fetch(`/api/cbt/exams/${exam.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "CLOSED" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to close exam");
      toast.success("Exam closed");
      loadExams();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to close exam");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch(`/api/cbt/exams/${deleteTarget.id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to delete");
      toast.success("Exam deleted");
      setDeleteTarget(null);
      loadExams();
      onDeleted();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to delete");
    }
  };

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={fSession} onValueChange={setFSession}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Session" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sessions</SelectItem>
            {sessions.map((s) => <SelectItem key={s.id} value={s.label}>{s.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={fTerm} onValueChange={setFTerm}>
          <SelectTrigger className="w-36"><SelectValue placeholder="Term" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All terms</SelectItem>
            {TERM_OPTIONS.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={fClass} onValueChange={setFClass}>
          <SelectTrigger className="w-36"><SelectValue placeholder="Class" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All classes</SelectItem>
            {classes.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={fStatus} onValueChange={setFStatus}>
          <SelectTrigger className="w-32"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All status</SelectItem>
            <SelectItem value="DRAFT">Draft</SelectItem>
            <SelectItem value="PUBLISHED">Published</SelectItem>
            <SelectItem value="CLOSED">Closed</SelectItem>
          </SelectContent>
        </Select>
        <Button className="ml-auto" onClick={openCreate}>
          <Plus className="size-4" /> Create Exam
        </Button>
      </div>

      {/* Subject-scope notice (teachers see only their own subjects' exams) */}
      {filterNote && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <Info className="mt-0.5 size-4 shrink-0" />
          <span>{filterNote}</span>
        </div>
      )}

      {/* Table */}
      <Card className="border shadow-sm">
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading exams...
            </div>
          ) : exams.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-16 text-center">
              <FileText className="size-10 text-muted-foreground/40" />
              <p className="text-sm font-medium">No exams found</p>
              <p className="max-w-sm text-xs text-muted-foreground">
                Create an exam, pick questions from the bank, set the timer and publish it to the class.
              </p>
              <Button size="sm" className="mt-2" onClick={openCreate}><Plus className="size-4" /> Create Exam</Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Exam</TableHead>
                    <TableHead className="hidden lg:table-cell">Session / Term</TableHead>
                    <TableHead className="text-center">Questions</TableHead>
                    <TableHead className="hidden md:table-cell">Window</TableHead>
                    <TableHead className="text-center">Attempts</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-36 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {exams.map((exam) => {
                    const meta = examStatusMeta(exam.status);
                    return (
                      <TableRow key={exam.id}>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <p className="max-w-56 truncate text-sm font-medium">{exam.title}</p>
                            {exam.assessmentType && (
                              <Badge variant="outline" className="shrink-0 border-indigo-200 bg-indigo-50 px-1.5 text-[10px] text-indigo-700" title="Linked to results - push scores from the Submissions tab">
                                {labelFor(exam.assessmentType) || exam.assessmentType}
                              </Badge>
                            )}
                            {!exam.showResultToStudent && (
                              <Badge variant="outline" className="shrink-0 px-1.5 text-[10px] text-muted-foreground" title="Students cannot see their scores - push them to results or enable 'Show score to student' in the exam settings">
                                <EyeOff className="mr-0.5 size-2.5" /> scores hidden
                              </Badge>
                            )}
                            {exam.theoryMode === "on_paper" && (
                              <Badge variant="outline" className="shrink-0 border-violet-200 bg-violet-50 px-1.5 text-[10px] text-violet-700" title="Theory Paper Mode - Section B theory is displayed read-only on screen; students write on paper answer sheets, teacher enters marks from the Submissions tab">
                                <PenLine className="mr-0.5 size-2.5" /> theory on paper
                              </Badge>
                            )}
                            {exam.releaseMode === "INDIVIDUAL" && (
                              <Badge variant="outline" className="shrink-0 border-amber-200 bg-amber-50 px-1.5 text-[10px] text-amber-700" title="Individual release - only students with a sitting see this exam, each in their own window">
                                <CalendarClock className="mr-0.5 size-2.5" /> individual
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {exam.subject} | {exam.class} | {exam.durationMinutes}min
                            {exam.shuffleQuestions && " | shuffled"}
                          </p>
                        </TableCell>
                        <TableCell className="hidden text-sm lg:table-cell">
                          <p>{exam.session}</p>
                          <p className="text-xs text-muted-foreground">{exam.term}</p>
                        </TableCell>
                        <TableCell className="text-center text-sm">
                          {exam.questionCount > 0 ? `${exam.questionCount} of ${exam._count?.questions ?? 0}` : exam._count?.questions ?? 0}
                        </TableCell>
                        <TableCell className="hidden text-xs md:table-cell">
                          <p>{formatDateTime(exam.startsAt)}</p>
                          <p className="text-muted-foreground">{'->'} {formatDateTime(exam.endsAt)}</p>
                        </TableCell>
                        <TableCell className="text-center text-sm">
                          {exam._count?.attempts ?? 0}
                          <span className="text-xs text-muted-foreground"> / {exam.attemptsAllowed}x per student</span>
                        </TableCell>
                        <TableCell><Badge variant="outline" className={meta.className}>{meta.label}</Badge></TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            {(exam._count?.attempts ?? 0) > 0 && (
                              <Button variant="ghost" size="icon" className="size-8" title="Submissions" onClick={() => onViewSubmissions(exam.id)}>
                                <BarChart3 className="size-3.5" />
                              </Button>
                            )}
                            <Button
                              variant="ghost" size="icon" className="size-8"
                              title="Individual release (per-student sittings)"
                              onClick={() => setSittingsExam(exam)}
                            >
                              <CalendarClock className="size-3.5" />
                            </Button>
                            {exam.status !== "CLOSED" && (
                              <Button
                                variant="ghost" size="icon" className="size-8"
                                title={exam.status === "PUBLISHED" ? "Unpublish" : "Publish"}
                                onClick={() => toggleStatus(exam)}
                              >
                                {exam.status === "PUBLISHED" ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                              </Button>
                            )}
                            {exam.status === "PUBLISHED" && (
                              <Button variant="ghost" size="icon" className="size-8" title="Close exam" onClick={() => closeExam(exam)}>
                                <Ban className="size-3.5" />
                              </Button>
                            )}
                            <Button
                              variant="ghost" size="icon" className="size-8"
                              title="Print questions (teacher review copy)"
                              onClick={() => setPrintExam(exam)}
                            >
                              <Printer className="size-3.5" />
                            </Button>
                            <Button
                              variant="ghost" size="icon" className="size-8"
                              title={(exam._count?.attempts ?? 0) > 0 ? "Edit attempts & result visibility" : "Edit"}
                              onClick={() => openEdit(exam)}
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                            {!isTeacherPortal && (
                              <Button variant="ghost" size="icon" className="size-8 text-red-600 hover:text-red-700" title="Delete" onClick={() => setDeleteTarget(exam)}>
                                <Trash2 className="size-3.5" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open && !saving) setDialogOpen(false); }}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
          {step === 1 ? (
            <>
              <DialogHeader>
                <DialogTitle>{editingId ? (limitedEdit ? "Edit Exam Settings" : "Edit Exam") : "Create Exam"}{limitedEdit ? "" : " - Details"}</DialogTitle>
                <DialogDescription>
                  {limitedEdit
                    ? "This exam already has submissions - only the attempts limit and result visibility can change. The paper, timing and questions stay locked."
                    : "Step 1 of 2 - exam details, timing & rules."}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label>Exam title *</Label>
                  <Input
                    value={form.title}
                    disabled={limitedEdit}
                    onChange={(e) => { setTitleEdited(true); setForm((f) => ({ ...f, title: e.target.value })); }}
                    placeholder="Auto-generated from subject & assessment - or type your own"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Description (optional)</Label>
                  <Textarea
                    rows={2}
                    value={form.description}
                    disabled={limitedEdit}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="Covers weeks 1-6: algebra, geometry basics..."
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Subject *</Label>
                    <Select value={form.subject || undefined} onValueChange={changeSubject} disabled={limitedEdit}>
                      <SelectTrigger><SelectValue placeholder="Select subject" /></SelectTrigger>
                      <SelectContent>{subjects.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Class *</Label>
                    <Select value={form.class || undefined} onValueChange={(v) => setForm((f) => ({ ...f, class: v }))} disabled={limitedEdit}>
                      <SelectTrigger><SelectValue placeholder="Select class" /></SelectTrigger>
                      <SelectContent>{classes.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label>Assessment type *</Label>
                  <Select value={form.assessmentType || "NONE"} onValueChange={(v) => changeAssessment(v === "NONE" ? "" : v)} disabled={limitedEdit}>
                    <SelectTrigger><SelectValue placeholder="Select where this score goes" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="NONE">Not linked (practice test - not recorded in results)</SelectItem>
                      {assessmentOptions.map((o) => (
                        <SelectItem key={o.key} value={o.key}>{o.label} - out of {o.max}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    {form.assessmentType && assessmentOptions.some((o) => o.key === form.assessmentType)
                      ? `Linked to ${labelFor(form.assessmentType)}: each student's best score is converted to the ${labelFor(form.assessmentType)} scale when you press "Push scores to Results" in the Submissions tab.`
                      : "Pick the assessment (from Settings -> CA Assessment) so scores can be pushed into the results sheet from the Submissions tab."}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Session *</Label>
                    <Select value={form.session || undefined} onValueChange={(v) => setForm((f) => ({ ...f, session: v }))} disabled={limitedEdit}>
                      <SelectTrigger><SelectValue placeholder="Select session" /></SelectTrigger>
                      <SelectContent>{sessions.map((s) => <SelectItem key={s.id} value={s.label}>{s.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Term *</Label>
                    <Select value={form.term} onValueChange={(v) => setForm((f) => ({ ...f, term: v }))} disabled={limitedEdit}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{TERM_OPTIONS.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label>Duration (min) *</Label>
                    <Input
                      type="number" min={1} max={300} value={form.durationMinutes} disabled={limitedEdit}
                      onChange={(e) => setForm((f) => ({ ...f, durationMinutes: Math.max(1, Number(e.target.value) || 1) }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Starts *</Label>
                    <Input type="datetime-local" value={form.startsAt} disabled={limitedEdit} onChange={(e) => setForm((f) => ({ ...f, startsAt: e.target.value }))} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Ends *</Label>
                    <Input type="datetime-local" value={form.endsAt} disabled={limitedEdit} onChange={(e) => setForm((f) => ({ ...f, endsAt: e.target.value }))} />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label>Questions per student</Label>
                    <Input
                      type="number" min={0} value={form.questionCount} disabled={limitedEdit}
                      onChange={(e) => setForm((f) => ({ ...f, questionCount: Math.max(0, Number(e.target.value) || 0) }))}
                    />
                    <p className="text-[11px] text-muted-foreground">0 = all selected</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Attempts allowed</Label>
                    <Input
                      type="number" min={1} max={10} value={form.attemptsAllowed}
                      onChange={(e) => setForm((f) => ({ ...f, attemptsAllowed: Math.max(1, Math.min(10, Number(e.target.value) || 1)) }))}
                    />
                    <p className="text-[11px] text-muted-foreground">Editable anytime - even after submissions</p>
                  </div>
                  <div className="space-y-3 pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs">Shuffle questions</Label>
                      <Switch checked={form.shuffleQuestions} disabled={limitedEdit} onCheckedChange={(v) => setForm((f) => ({ ...f, shuffleQuestions: v }))} />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs">Shuffle options</Label>
                      <Switch checked={form.shuffleOptions} disabled={limitedEdit} onCheckedChange={(v) => setForm((f) => ({ ...f, shuffleOptions: v }))} />
                    </div>
                  </div>
                </div>

                {/* Result visibility - always editable, even for exams with submissions */}
                <div className={`flex items-start justify-between gap-3 rounded-lg border p-3.5 ${form.showResultToStudent ? "border-emerald-200 bg-emerald-50/50" : "bg-muted/30"}`}>
                  <div className="min-w-0">
                    <Label className="text-sm font-medium">Show score to student after submission</Label>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {form.showResultToStudent
                        ? "Students see their score & percentage immediately after submitting."
                        : "Recommended: students see only a confirmation - their score stays private until you push it to the results sheet."}
                    </p>
                  </div>
                  <Switch
                    checked={form.showResultToStudent}
                    onCheckedChange={(v) => setForm((f) => ({ ...f, showResultToStudent: v }))}
                    className="mt-1 shrink-0"
                  />
                </div>

                {/* A31 - Theory Paper Mode: how THEORY questions in this exam are answered.
                    Objectives (MCQ / True-False) are ALWAYS answered on the system. */}
                <div className={`space-y-2.5 rounded-lg border p-3.5 ${form.theoryMode === "on_paper" ? "border-violet-200 bg-violet-50/40" : "bg-muted/30"}`}>
                  <div>
                    <Label className="text-sm font-medium">Theory paper mode</Label>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      How THEORY questions are answered. Objectives (MCQ / True-False) are always answered on the system and auto-scored.
                    </p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={limitedEdit}
                      onClick={() => setForm((f) => ({ ...f, theoryMode: "typed" }))}
                      className={`flex items-start gap-2.5 rounded-lg border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${
                        form.theoryMode !== "on_paper"
                          ? "border-indigo-300 bg-white ring-1 ring-indigo-200"
                          : "border-border bg-white/60 hover:bg-muted/40"
                      }`}
                    >
                      <Keyboard className="mt-0.5 size-4 shrink-0 text-indigo-600" />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">Type in the portal</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          Students type theory answers on the system; the teacher grades them online from the Submissions tab.
                        </span>
                      </span>
                      {form.theoryMode !== "on_paper" && <Check className="ml-auto size-4 shrink-0 text-indigo-600" />}
                    </button>
                    <button
                      type="button"
                      disabled={limitedEdit}
                      onClick={() => setForm((f) => ({ ...f, theoryMode: "on_paper" }))}
                      className={`flex items-start gap-2.5 rounded-lg border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${
                        form.theoryMode === "on_paper"
                          ? "border-violet-300 bg-white ring-1 ring-violet-200"
                          : "border-border bg-white/60 hover:bg-muted/40"
                      }`}
                    >
                      <PenLine className="mt-0.5 size-4 shrink-0 text-violet-600" />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">Answer sheet on paper</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          Section B shows the theory questions read-only on screen (exam-paper style). Students write on physical answer sheets - zero question-paper printing. Marks are entered per question from the Submissions tab.
                        </span>
                      </span>
                      {form.theoryMode === "on_paper" && <Check className="ml-auto size-4 shrink-0 text-violet-600" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {limitedEdit
                      ? "Theory mode is locked - this exam already has submissions."
                      : form.theoryMode === "on_paper"
                        ? "On-paper exams: students see Section B on their screen (or the projector) and write answers on paper. The answer sheet still needs the exam header and their name."
                        : "Tip: choose on-paper mode to eliminate question-paper printing - one screen (or projector) replaces every printed copy."}
                  </p>
                </div>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
                {limitedEdit ? (
                  <Button onClick={saveSettingsOnly} disabled={saving}>
                    {saving && <Loader2 className="size-4 animate-spin" />} Save changes
                  </Button>
                ) : (
                  <Button onClick={goStep2}>Next: Pick questions <ChevronRight className="size-4" /></Button>
                )}
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Pick Questions</DialogTitle>
                <DialogDescription>
                  Step 2 of 2 - {selectedPool} selected from the {form.subject} bank.
                  {form.questionCount > 0 && selectedPool >= form.questionCount
                    ? ` Each student receives ${form.questionCount}.`
                    : " Each student receives all selected questions."}
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-wrap items-center gap-2">
                <Select value={bankSubject} onValueChange={(v) => { setBankSubject(v); loadBank(v, bankClass); }}>
                  <SelectTrigger className="w-44"><SelectValue placeholder="Subject" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All subjects</SelectItem>
                    {subjects.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={bankClass} onValueChange={(v) => { setBankClass(v); loadBank(bankSubject, v); }}>
                  <SelectTrigger className="w-40"><SelectValue placeholder="Class" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All classes</SelectItem>
                    {classes.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
                <div className="relative">
                  <Input
                    value={bankSearch}
                    onChange={(e) => setBankSearch(e.target.value)}
                    placeholder="Search bank..."
                    className="w-40"
                  />
                </div>
                <span className="text-xs text-muted-foreground">
                  {bankLoading ? "Loading..." : `${visibleBank.length} question${visibleBank.length === 1 ? "" : "s"} listed`}
                </span>
                <div className="ml-auto flex gap-2">
                  <Button variant="outline" size="sm" onClick={checkAllVisible} disabled={bankLoading || visibleBank.length === 0}>
                    <ListChecks className="size-4" /> Check all ({visibleBank.length})
                  </Button>
                  {selectedPool > 0 && (
                    <Button variant="ghost" size="sm" onClick={() => setForm((f) => ({ ...f, questionIds: [] }))}>Clear selection</Button>
                  )}
                </div>
              </div>

              {form.theoryMode === "on_paper" && (
                <div className="flex items-start gap-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-800">
                  <PenLine className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    Theory Paper Mode is ON: THEORY questions in this exam are shown read-only on screen as Section B - students write the answers on paper answer sheets. Pick Objectives (MCQ / True-False) for the auto-scored Section A.
                  </span>
                </div>
              )}

              <ScrollArea className="h-72 rounded-md border">
                {bankLoading ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" /> Loading bank...
                  </div>
                ) : visibleBank.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-12 text-center">
                    <FileText className="size-8 text-muted-foreground/40" />
                    <p className="text-sm font-medium">
                      {bankSearch || bankClass !== "all" ? "No questions match your filters" : "No questions in the bank for this subject"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {bankSearch || bankClass !== "all"
                        ? "Try a different word, or set Class back to All classes (questions tagged 'any class' always stay listed)."
                        : `The bank has no ${form.subject} questions yet - add or generate them in the Question Bank tab (make sure the subject matches).`}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y">
                    {visibleBank.map((q) => {
                      const checked = form.questionIds.includes(q.id);
                      return (
                        <label key={q.id} className="flex cursor-pointer items-start gap-3 p-3 hover:bg-muted/50">
                          <Checkbox className="mt-0.5" checked={checked} onCheckedChange={() => toggleQuestion(q.id)} />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium leading-snug">{q.text}</p>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {typeLabel(q.type)} | {q.marks} mark{q.marks > 1 ? "s" : ""}
                              {q.subject ? ` | ${q.subject}` : ""}
                              {q.class ? ` | ${q.class}` : " | any class"}
                            </p>
                          </div>
                          {checked && <Check className="size-4 shrink-0 text-emerald-600" />}
                        </label>
                      );
                    })}
                  </div>
                )}
              </ScrollArea>

              <DialogFooter className="gap-2 sm:gap-0">
                <Button variant="outline" onClick={() => setStep(1)} disabled={saving}>
                  <ChevronLeft className="size-4" /> Back
                </Button>
                <div className="ml-auto flex gap-2">
                  <Button variant="outline" onClick={() => handleSubmit(false)} disabled={saving || selectedPool < 1}>
                    {saving && <Loader2 className="size-4 animate-spin" />} Save as Draft
                  </Button>
                  <Button onClick={() => handleSubmit(true)} disabled={saving || selectedPool < 1}>
                    <Rocket className="size-4" /> Publish Now
                  </Button>
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this exam?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{deleteTarget?.title}&rdquo; and all its submissions will be permanently deleted. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={handleDelete}>Delete exam</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* A27 - printable question paper (review copy for the subject teacher) */}
      {printExam && (
        <CbtExamPrint examId={printExam.id} onClose={() => setPrintExam(null)} />
      )}

      {/* A39-1 - individual release (per-student sittings) */}
      <CbtSittingsDialog
        exam={sittingsExam}
        open={!!sittingsExam}
        onClose={() => setSittingsExam(null)}
        onChanged={loadExams}
      />
    </div>
  );
}
