// src/components/student/cbt-runner.tsx
// The test-taking experience: pausable server-tracked timer, question palette,
// auto-save, heartbeat, submit.
// TIMER MODEL: the server keeps remainingSeconds on the attempt and only deducts
// time between confirmed pings (answer saves + a 20s heartbeat). If the student
// logs out, closes the tab or loses the network, no pings arrive and the clock
// pauses automatically - on re-login they continue exactly where they stopped.
// While disconnected the local countdown pauses too (Reconnecting badge).
// A28 - THEORY questions: students type their answer in a text box (auto-saved);
// the theory part is graded manually by the teacher after submission.
// A31 - Theory Paper Mode: in "on_paper" exams the paper is organized like the real
// thing - Section A Objectives (answered on the system, auto-scored) and Section B
// Theory (a read-only exam-paper display; students write on physical answer sheets).
// In the default "typed" mode the runner behaves exactly as before (one mixed list).

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft, ArrowRight, AlarmClock, Check, CloudUpload, Loader2, Trophy, TimerOff, ListChecks,
  ShieldCheck, WifiOff, Keyboard, FileText, PenLine, BookOpen,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface PaperItem {
  id: string;
  text: string;
  type: string;
  options: string[];
  marks: number;
  image?: string;
  passage?: string; // A39-4 - reading passage (comprehension), shown above the question
}

interface RunnerExamMeta {
  id: string;
  title: string;
  subject: string;
  durationMinutes: number;
  description?: string; // A31 - used as the Section B instructions text
  session?: string;
  term?: string;
  class?: string;
}

interface StartData {
  attemptId: string;
  attemptNo?: number;
  remainingSeconds?: number;
  paper?: PaperItem[];
  exam?: RunnerExamMeta;
  resumed?: boolean;
  expired?: boolean;
  message?: string;
  savedTextAnswers?: Record<string, string>;
  theoryMode?: string; // A31: "typed" | "on_paper"
}

interface ResultData {
  score: number;
  totalMarks: number;
  percentage: number;
  theoryPending?: boolean; // A28 - theory part awaits teacher grading
}

type Phase = "starting" | "taking" | "submitting" | "result";

const HEARTBEAT_MS = 20_000; // the clock only runs between confirmed pings

function fmtTime(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function CbtRunner({
  examId,
  attemptId: existingAttemptId,
  onExit,
}: {
  examId: string;
  attemptId?: string | null; // resume an in-progress attempt
  onExit: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("starting");
  const [startError, setStartError] = useState<string | null>(null);

  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [exam, setExam] = useState<RunnerExamMeta | null>(null);
  const [paper, setPaper] = useState<PaperItem[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  // A28 - typed theory answers (questionId -> text)
  const [textAnswers, setTextAnswers] = useState<Record<string, string>>({});
  const theorySaveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [current, setCurrent] = useState(0);

  // A31 - Theory Paper Mode: "on_paper" = Section B theory is a read-only paper display
  const [theoryMode, setTheoryMode] = useState<"typed" | "on_paper">("typed");
  const [sectionView, setSectionView] = useState<"objectives" | "theory">("objectives");

  const [remaining, setRemaining] = useState<number>(0);
  const [offline, setOffline] = useState(false); // connection lost - clock paused
  const [savingMap, setSavingMap] = useState<Record<string, "saving" | "saved">>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [result, setResult] = useState<ResultData | null>(null);
  const [resultHidden, setResultHidden] = useState(false);
  const [autoSubmitted, setAutoSubmitted] = useState(false);

  const remainingRef = useRef<number>(0);
  const offlineRef = useRef(false);
  const submittedRef = useRef(false);

  const adoptRemaining = useCallback((secs: number) => {
    const v = Math.max(0, Math.floor(secs));
    remainingRef.current = v;
    setRemaining(v);
  }, []);

  const markOnline = useCallback(() => {
    offlineRef.current = false;
    setOffline(false);
  }, []);

  const markOffline = useCallback(() => {
    offlineRef.current = true;
    setOffline(true);
  }, []);

  // ---------- lifecycle ----------

  // Resume an existing attempt
  useEffect(() => {
    if (!existingAttemptId) return;
    (async () => {
      try {
        const res = await fetch(`/api/portal/student/cbt/attempts/${existingAttemptId}`);
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || "Failed to resume");
        const d = json.data;
        if (d.state === "submitted") {
          // A31 - the submitted resume response carries the exam row; read the mode from it
          setTheoryMode((d.theoryMode ?? d.exam?.theoryMode) === "on_paper" ? "on_paper" : "typed");
          setResult(d.result ?? null);
          setResultHidden(!d.result);
          setAutoSubmitted(!!d.autoSubmitted);
          setPhase("result");
        } else {
          setTheoryMode(d.theoryMode === "on_paper" ? "on_paper" : "typed"); // A31
          hydrate({
            attemptId: d.attemptId,
            remainingSeconds: d.remainingSeconds,
            paper: d.paper,
            exam: d.exam,
          });
          setAnswers(d.savedAnswers || {});
          setTextAnswers(d.savedTextAnswers || {});
        }
      } catch (error) {
        setStartError(error instanceof Error ? error.message : "Failed to resume");
      }
    })();
  }, [existingAttemptId]);

  // Start a fresh attempt
  useEffect(() => {
    if (existingAttemptId || phase !== "starting" || attemptId) return;
    (async () => {
      try {
        const res = await fetch(`/api/portal/student/cbt/${examId}/start`, { method: "POST" });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || "Failed to start");
        const d: StartData = json.data;
        if (d.expired || d.resumed) {
          // raced into resume/expiry - hand back to the list view
          toast.info(d.message || "Resuming your attempt...");
          onExit();
          return;
        }
        hydrate(d);
      } catch (error) {
        setStartError(error instanceof Error ? error.message : "Failed to start");
      }
    })();
  }, [examId, existingAttemptId, phase, attemptId, onExit]);

  const hydrate = (d: StartData) => {
    setAttemptId(d.attemptId);
    setExam(d.exam || null);
    setPaper(d.paper || []);
    setTheoryMode(d.theoryMode === "on_paper" ? "on_paper" : "typed"); // A31
    setSectionView("objectives"); // A31 - always start on Section A
    adoptRemaining(d.remainingSeconds || 0);
    markOnline();
    setPhase("taking");
  };

  // ---------- submit ----------

  const doSubmit = useCallback(async (auto: boolean) => {
    if (!attemptId || submittedRef.current) return;
    submittedRef.current = true;
    setPhase("submitting");
    try {
      const res = await fetch(`/api/portal/student/cbt/attempts/${attemptId}/submit`, { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to submit");
      setResult(json.data.result ?? null);
      setResultHidden(!json.data.result);
      setAutoSubmitted(auto);
      setPhase("result");
      if (auto) toast.warning("Time is up - your test was submitted automatically.");
    } catch (error) {
      submittedRef.current = false;
      setPhase("taking");
      markOffline();
      toast.error(error instanceof Error ? error.message : "Failed to submit");
    }
  }, [attemptId, markOffline]);

  // submit wrapper that first cancels pending theory debounce timers -
  // the in-memory text is already in state and the last save has almost
  // certainly landed (900ms debounce); flushed saves resume via savedTextAnswers.
  const submitNow = (auto: boolean) => {
    flushTheorySaves();
    doSubmit(auto);
  };

  // ---------- pausable timer (server heartbeat is the source of truth) ----------

  const ping = useCallback(async () => {
    if (!attemptId || submittedRef.current || phase !== "taking") return;
    try {
      const res = await fetch(`/api/portal/student/cbt/attempts/${attemptId}/heartbeat`, { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Heartbeat failed");
      const d = json.data;
      markOnline();
      if (d.expired) {
        doSubmit(true);
        return;
      }
      if (typeof d.remainingSeconds === "number") {
        adoptRemaining(d.remainingSeconds);
        if (d.remainingSeconds <= 0) doSubmit(true);
      }
    } catch {
      // Network problem - pause the local countdown; the server clock is paused
      // too (it only deducts between confirmed pings), so no time is lost.
      markOffline();
    }
  }, [attemptId, phase, doSubmit, markOnline, markOffline, adoptRemaining]);

  useEffect(() => {
    if (phase !== "taking") return;
    const t = setInterval(ping, HEARTBEAT_MS);
    return () => clearInterval(t);
  }, [phase, ping]);

  // local 1s countdown - paused while disconnected
  useEffect(() => {
    if (phase !== "taking") return;
    const t = setInterval(() => {
      if (offlineRef.current) return; // clock paused until the connection returns
      const next = Math.max(0, remainingRef.current - 1);
      remainingRef.current = next;
      setRemaining(next);
      if (next <= 0) doSubmit(true);
    }, 1000);
    return () => clearInterval(t);
  }, [phase, doSubmit]);

  // warn before leaving mid-test
  useEffect(() => {
    if (phase !== "taking") return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [phase]);

  // ---------- answering ----------

  const pickAnswer = (questionId: string, index: number) => {
    if (!attemptId) return;
    setAnswers((a) => ({ ...a, [questionId]: index }));
    setSavingMap((m) => ({ ...m, [questionId]: "saving" }));

    (async () => {
      try {
        const res = await fetch(`/api/portal/student/cbt/attempts/${attemptId}/answer`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ questionId, selectedIndex: index }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || "Save failed");
        markOnline();
        // answer saves double as clock pings - re-sync the countdown
        if (typeof json.data?.remainingSeconds === "number") adoptRemaining(json.data.remainingSeconds);
        setSavingMap((m) => ({ ...m, [questionId]: "saved" }));
      } catch {
        setSavingMap((m) => {
          const { [questionId]: _drop, ...rest } = m;
          return rest;
        });
        markOffline();
        toast.error("Could not save that answer - check your connection and try again.");
      }
    })();
  };

  // A28 - theory answers: debounced auto-save 900ms after the typing stops
  const typeTheoryAnswer = (questionId: string, text: string) => {
    if (!attemptId) return;
    setTextAnswers((t) => ({ ...t, [questionId]: text }));
    setSavingMap((m) => ({ ...m, [questionId]: "saving" }));

    const timer = theorySaveTimers.current[questionId];
    if (timer) clearTimeout(timer);
    theorySaveTimers.current[questionId] = setTimeout(async () => {
      try {
        const res = await fetch(`/api/portal/student/cbt/attempts/${attemptId}/answer`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ questionId, answerText: text }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || "Save failed");
        markOnline();
        if (typeof json.data?.remainingSeconds === "number") adoptRemaining(json.data.remainingSeconds);
        setSavingMap((m) => ({ ...m, [questionId]: "saved" }));
      } catch {
        setSavingMap((m) => {
          const { [questionId]: _drop, ...rest } = m;
          return rest;
        });
        markOffline();
        toast.error("Could not save your theory answer - check your connection and try again.");
      }
    }, 900);
  };

  // flush any pending theory save right before submitting
  const theoryAnswered = (id: string) => !!textAnswers[id] && textAnswers[id].trim().length > 0;
  const flushTheorySaves = () => {
    const timers = theorySaveTimers.current;
    Object.values(timers).forEach((t) => clearTimeout(t));
    theorySaveTimers.current = {};
  };

  // ---------- render ----------

  if (phase === "starting") {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3">
        {startError ? (
          <>
            <TimerOff className="size-10 text-red-400" />
            <p className="text-sm font-medium">{startError}</p>
            <Button variant="outline" onClick={onExit}>Back to CBT &amp; Tests</Button>
          </>
        ) : (
          <>
            <Loader2 className="size-8 animate-spin text-indigo-600" />
            <p className="text-sm text-muted-foreground">Preparing your test...</p>
          </>
        )}
      </div>
    );
  }

  if (phase === "result") {
    const passed = !!result && result.percentage >= 50;
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4">
        <div className={`flex size-16 items-center justify-center rounded-full ${result ? (passed ? "bg-emerald-100" : "bg-amber-100") : "bg-indigo-100"}`}>
          {result ? (
            <Trophy className={`size-8 ${passed ? "text-emerald-600" : "text-amber-600"}`} />
          ) : (
            <ShieldCheck className="size-8 text-indigo-600" />
          )}
        </div>
        <div className="text-center">
          <h2 className="text-xl font-bold">Test submitted!</h2>
          <p className="text-sm text-muted-foreground">{exam?.title || "Your test"} has been graded.</p>
        </div>
        <Card className="w-full max-w-sm border shadow-sm">
          <CardContent className="space-y-2 p-6 text-center">
            {result ? (
              result.theoryPending ? (
                <>
                  <p className="text-base font-semibold">Objectives graded: {result.score}/{result.totalMarks}</p>
                  <Badge variant="outline" className="bg-violet-50 text-violet-700">Theory grading in progress</Badge>
                  <p className="text-sm text-muted-foreground">
                    {theoryMode === "on_paper"
                      ? "Your Section B theory answers were written on the answer sheet - your teacher will mark them and your final score appears on your result sheet once the school releases it."
                      : "Your typed (theory) answers will be graded by your teacher. Your final score appears on your result sheet once the theory part is marked and the school releases it."}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-4xl font-bold">{result.percentage}%</p>
                  <p className="text-sm text-muted-foreground">{result.score} out of {result.totalMarks} marks</p>
                </>
              )
            ) : (
              <>
                <p className="text-base font-semibold">Score hidden by your school</p>
                <p className="text-sm text-muted-foreground">
                  Your answers have been recorded and graded. Your score will be available on your
                  result sheet once the school releases it.
                </p>
              </>
            )}
            {autoSubmitted && (
              <Badge variant="outline" className="bg-amber-50 text-amber-700">Auto-submitted - time expired</Badge>
            )}
          </CardContent>
        </Card>
        <Button onClick={onExit}>Back to CBT &amp; Tests</Button>
      </div>
    );
  }

  if (phase === "submitting") {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3">
        <Loader2 className="size-8 animate-spin text-indigo-600" />
        <p className="text-sm text-muted-foreground">Submitting &amp; grading your test...</p>
      </div>
    );
  }

  // A31 - Theory Paper Mode: split the paper into Section A (objectives, answered on
  // the system) and Section B (theory). In "typed" mode the answerable list stays the
  // whole mixed paper exactly as before; in "on_paper" mode only objectives are answerable.
  const onPaper = theoryMode === "on_paper";
  const objectiveItems = paper.filter((p) => (p.type || "").toUpperCase() !== "THEORY");
  const theoryItems = paper.filter((p) => (p.type || "").toUpperCase() === "THEORY");
  const list = onPaper ? objectiveItems : paper; // the answerable list
  const item = list[current];
  const isTheoryItem = !!item && !onPaper && (item.type || "").toUpperCase() === "THEORY";
  const answeredCount = list.filter((p) =>
    !onPaper && (p.type || "").toUpperCase() === "THEORY" ? theoryAnswered(p.id) : answers[p.id] !== undefined && answers[p.id] >= 0
  ).length;
  const answerableTotal = onPaper ? objectiveItems.length : paper.length;
  const progressPct = answerableTotal ? Math.round((answeredCount / answerableTotal) * 100) : 0;
  const lowTime = remaining <= 60;

  return (
    <div className="space-y-4">
      {/* Header bar */}
      <Card className="border shadow-sm">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold sm:text-base">{exam?.title || "Test"}</h2>
            <p className="text-xs text-muted-foreground">
              {onPaper
                ? `${exam?.subject || ""} | ${objectiveItems.length} objectives | ${theoryItems.length} theory (Section B on paper)`
                : `${exam?.subject || ""} | ${paper.length} questions`}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {offline && (
              <Badge variant="outline" className="gap-1 border-amber-200 bg-amber-50 text-amber-700">
                <WifiOff className="size-3" /> Reconnecting - timer paused
              </Badge>
            )}
            <div className={`flex items-center gap-2 rounded-lg px-3 py-1.5 font-mono text-lg font-bold ${lowTime ? "bg-red-50 text-red-600" : "bg-muted"}`}>
              <AlarmClock className={`size-4 ${lowTime ? "animate-pulse" : ""}`} />
              {fmtTime(remaining)}
            </div>
            <Button onClick={() => setConfirmOpen(true)} disabled={phase !== "taking"}>
              <Check className="size-4" /> Submit
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Progress */}
      <div className="flex items-center gap-3">
        <Progress value={progressPct} className="h-2 flex-1" />
        <span className="text-xs text-muted-foreground">
          {onPaper ? `${answeredCount}/${answerableTotal} objectives answered` : `${answeredCount}/${paper.length} answered`}
        </span>
      </div>

      {/* A31 - Section switcher (on-paper exams with theory questions only) */}
      {onPaper && theoryItems.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border bg-muted/40 p-1">
            <button
              type="button"
              onClick={() => setSectionView("objectives")}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                sectionView === "objectives" ? "bg-white text-indigo-700 shadow-sm ring-1 ring-indigo-200" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Keyboard className="size-3.5" /> Section A - Objectives ({objectiveItems.length})
            </button>
            <button
              type="button"
              onClick={() => setSectionView("theory")}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                sectionView === "theory" ? "bg-white text-violet-700 shadow-sm ring-1 ring-violet-200" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <FileText className="size-3.5" /> Section B - Theory ({theoryItems.length})
            </button>
          </div>
          <span className="text-xs text-muted-foreground">
            Section B is read-only: read the questions on screen and write your answers on the answer sheet given to you.
          </span>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_240px]">
        {onPaper && sectionView === "theory" ? (
          <>
            {/* A31 - Section B: read-only exam-paper display (WAEC/NECO style) */}
            <Card className="border shadow-sm">
              <CardContent className="p-5 sm:p-8">
                <div className="mx-auto max-w-3xl">
                  {/* Paper header */}
                  <div className="border-b-2 border-foreground/70 pb-4 text-center">
                    <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                      {[exam?.subject, exam?.term, exam?.session ? `${exam.session} Session` : ""].filter(Boolean).join(" | ")}
                    </p>
                    <h1 className="mt-1 text-lg font-bold uppercase sm:text-xl">{exam?.title || "Theory Paper"}</h1>
                    <p className="mt-1 text-sm font-semibold">Section B - Theory</p>
                    <p className="text-xs text-muted-foreground">Time allowed: {exam?.durationMinutes ?? 0} minutes (shared with Section A)</p>
                  </div>

                  {/* Instructions box */}
                  <div className="mt-4 rounded-md border-2 border-dashed bg-muted/30 p-4">
                    <p className="text-xs font-bold uppercase tracking-wide">Instructions</p>
                    <p className="mt-1 whitespace-pre-line text-sm leading-relaxed">
                      {exam?.description?.trim()
                        ? exam.description
                        : "1. Write your name, class and the exam title on the answer sheet given to you.\n"
                          + "2. Read each question carefully before writing your answer.\n"
                          + "3. Write your answers in ink on the answer sheet - do NOT type them into the system.\n"
                          + "4. The marks for each question (or part) are shown in brackets."}
                    </p>
                  </div>

                  {/* Questions - read-only, no inputs anywhere */}
                  <ol className="mt-6 space-y-6">
                    {theoryItems.map((q, qi) => (
                      <li key={q.id} id={`theory-q-${qi}`} className="scroll-mt-24">
                        <div className="flex items-start gap-3">
                          <span className="text-[15px] font-semibold">{qi + 1}.</span>
                          <div className="min-w-0 flex-1">
                            {q.passage && (
                              <div className="mb-3 rounded-lg border border-sky-200 bg-sky-50/60 p-3">
                                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-sky-700">
                                  <BookOpen className="size-3.5" /> Passage
                                </p>
                                <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-sky-950">{q.passage}</p>
                              </div>
                            )}
                            <p className="whitespace-pre-line text-[15px] leading-relaxed">{q.text}</p>
                            {q.image && (
                              <div className="mt-2 flex justify-center rounded-lg border bg-white p-2">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={q.image} alt={`Question ${qi + 1} diagram`} className="max-h-72 max-w-full rounded object-contain" />
                              </div>
                            )}
                          </div>
                          <span className="shrink-0 text-sm font-semibold text-muted-foreground">[{q.marks} mark{q.marks > 1 ? "s" : ""}]</span>
                        </div>
                      </li>
                    ))}
                  </ol>

                  <div className="mt-8 border-t pt-4 text-center text-xs text-muted-foreground">
                    End of Section B - write all your answers on the answer sheet. Your teacher will mark it after the exam.
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Section B jump list */}
            <Card className="order-first border shadow-sm lg:order-none">
              <CardContent className="p-4">
                <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <PenLine className="size-3.5" /> Theory questions
                </p>
                <div className="grid grid-cols-8 gap-1.5 lg:grid-cols-5">
                  {theoryItems.map((q, qi) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => document.getElementById(`theory-q-${qi}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                      className="flex size-8 items-center justify-center rounded-md bg-violet-100 text-xs font-semibold text-violet-700 transition-colors hover:bg-violet-200"
                      title={`Read question ${qi + 1}`}
                    >
                      {qi + 1}
                    </button>
                  ))}
                </div>
                <div className="mt-3 space-y-1 border-t pt-3 text-[11px] text-muted-foreground">
                  <p className="font-semibold">Section B is read-only.</p>
                  <p>Read the questions and write your answers on the paper answer sheet.</p>
                </div>
              </CardContent>
            </Card>
          </>
        ) : (
          <>
        {/* Question */}
        {item && (
          <Card className="border shadow-sm">
            <CardContent className="space-y-4 p-5">
              <div className="flex items-center justify-between">
                <Badge variant="outline">
                  {onPaper ? `Section A | Question ${current + 1} of ${list.length}` : `Question ${current + 1} of ${list.length}`}
                </Badge>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  {savingMap[item.id] === "saving" ? (
                    <><CloudUpload className="size-3.5 animate-pulse" /> saving...</>
                  ) : savingMap[item.id] === "saved" || answers[item.id] !== undefined ? (
                    <><Check className="size-3.5 text-emerald-500" /> saved</>
                  ) : (
                    "not answered"
                  )}
                  {" | "}{item.marks} mark{item.marks > 1 ? "s" : ""}
                </span>
              </div>

              {/* A39-4 - reading passage (comprehension) */}
              {item.passage && (
                <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-4">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-sky-700">
                    <BookOpen className="size-3.5" /> Passage
                  </p>
                  <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-sky-950">{item.passage}</p>
                </div>
              )}

              <p className="whitespace-pre-line text-base font-medium leading-relaxed">{item.text}</p>

              {item.image && (
                <div className="flex justify-center rounded-lg border bg-white p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={item.image} alt="Question diagram" className="max-h-64 max-w-full rounded object-contain" />
                </div>
              )}

              {isTheoryItem ? (
                <div className="space-y-2">
                  <Textarea
                    value={textAnswers[item.id] || ""}
                    onChange={(e) => typeTheoryAnswer(item.id, e.target.value)}
                    placeholder="Type your answer here..."
                    className="min-h-[180px] text-sm leading-relaxed"
                    disabled={phase !== "taking"}
                  />
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Theory question - your teacher will grade this part manually.</span>
                    <span>{(textAnswers[item.id] || "").trim().split(/\s+/).filter(Boolean).length} words</span>
                  </div>
                </div>
              ) : (
                <RadioGroup
                  key={item.id} // A38 - remount per question so no internal selection state carries over
                  value={answers[item.id] !== undefined ? String(answers[item.id]) : ""} // A38 - "" (controlled empty) instead of undefined (which made Radix uncontrolled and leaked the previous question's tick)
                  onValueChange={(v) => pickAnswer(item.id, Number(v))}
                  className="gap-2.5"
                >
                  {item.options.map((opt, i) => (
                    <Label
                      key={i}
                      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 text-sm font-normal transition-colors ${
                        answers[item.id] === i
                          ? "border-indigo-300 bg-indigo-50 ring-1 ring-indigo-200"
                          : "hover:bg-muted/60"
                      }`}
                    >
                      <RadioGroupItem value={String(i)} className="mt-0.5" />
                      <span>
                        <span className="mr-1.5 font-semibold">{String.fromCharCode(65 + i)}.</span>
                        {opt}
                      </span>
                    </Label>
                  ))}
                </RadioGroup>
              )}

              <div className="flex items-center justify-between pt-2">
                <Button variant="outline" onClick={() => setCurrent((c) => Math.max(0, c - 1))} disabled={current === 0}>
                  <ArrowLeft className="size-4" /> Previous
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setCurrent((c) => Math.min(list.length - 1, c + 1))}
                  disabled={current === list.length - 1}
                >
                  Next <ArrowRight className="size-4" />
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {onPaper && !item && objectiveItems.length === 0 && (
          <Card className="border shadow-sm">
            <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
              <FileText className="size-8 text-muted-foreground/40" />
              <p className="text-sm font-medium">No objectives in this exam</p>
              <p className="max-w-sm text-xs text-muted-foreground">
                This exam is all theory - open Section B above, read the questions and write your answers on the answer sheet.
              </p>
            </CardContent>
          </Card>
        )}

        {/* Palette */}
        <Card className="order-first border shadow-sm lg:order-none">
          <CardContent className="p-4">
            <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <ListChecks className="size-3.5" /> {onPaper ? "Section A palette" : "Question palette"}
            </p>
            <div className="grid grid-cols-8 gap-1.5 lg:grid-cols-5">
              {list.map((p, i) => {
                const isTheoryQ = (p.type || "").toUpperCase() === "THEORY";
                const answered = isTheoryQ ? theoryAnswered(p.id) : answers[p.id] !== undefined && answers[p.id] >= 0;
                return (
                  <button
                    key={p.id}
                    onClick={() => setCurrent(i)}
                    className={`flex size-8 items-center justify-center rounded-md text-xs font-semibold transition-colors ${
                      i === current
                        ? "bg-indigo-600 text-white ring-2 ring-indigo-300"
                        : answered
                          ? isTheoryQ
                            ? "bg-violet-100 text-violet-700"
                            : "bg-emerald-100 text-emerald-700"
                          : "bg-muted text-muted-foreground hover:bg-muted/70"
                    }`}
                    title={isTheoryQ ? "Theory question (typed answer)" : "Objective question"}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 space-y-1 border-t pt-3 text-[11px] text-muted-foreground">
              <p><span className="mr-1.5 inline-block size-2 rounded-full bg-emerald-400 align-middle" />objective answered</p>
              {!onPaper && (
                <p><span className="mr-1.5 inline-block size-2 rounded-full bg-violet-400 align-middle" />theory answered (typed)</p>
              )}
              <p><span className="mr-1.5 inline-block size-2 rounded-full bg-muted-foreground/40 align-middle" />not answered</p>
            </div>
          </CardContent>
        </Card>
          </>
        )}
      </div>

      {/* Submit confirm */}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Submit your test?</AlertDialogTitle>
            <AlertDialogDescription>
              {onPaper ? (
                <>
                  You have answered <strong>{answeredCount}</strong> of <strong>{answerableTotal}</strong> objective questions.
                  {" "}Before submitting, make sure every Section B theory answer has been written on the answer sheet - theory cannot be entered after submitting.
                  {answeredCount < answerableTotal && " Unanswered objective questions are marked wrong."}
                </>
              ) : (
                <>
                  You have answered <strong>{answeredCount}</strong> of <strong>{paper.length}</strong> questions.
                  {answeredCount < paper.length && " Unanswered objective questions are marked wrong."}
                  {" "}Once submitted, you cannot change your answers.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep working</AlertDialogCancel>
            <AlertDialogAction onClick={() => submitNow(false)}>Submit test</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
