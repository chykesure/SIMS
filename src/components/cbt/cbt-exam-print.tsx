// src/components/cbt/cbt-exam-print.tsx
// A27 - printable question paper for teacher review (before publishing).
// Opens as a full-screen overlay over the Exams tab, renders the exam as a
// clean A4 paper - school header, exam meta, instructions, numbered questions
// with options, and (optionally) the answer key + explanations so the subject
// teacher can vet every question, then hit Print.
// A35 - the paper is laid out as a real exam paper: SECTION A - OBJECTIVE
// QUESTIONS (MCQ / True-False, auto-scored) first, then SECTION B - THEORY
// QUESTIONS with its own instruction line (typed in the portal or written on
// answer sheets depending on the exam's theory mode). The answer key is split
// per section too.
//
// Print mechanics: the paper lives in a React portal on <body> and uses the
// classic visibility trick - on screen you see the overlay; when printing,
// everything on the page is hidden EXCEPT #cbt-print-area, which is forced
// back into normal document flow so it paginates across multiple A4 pages.

"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Printer, X, AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

interface PrintQuestion {
  id: string;
  text: string;
  type: string;
  options: unknown; // Prisma Json - string[] (TRUE_FALSE uses ["True", "False"]); THEORY -> []
  marks: number;
  correctIndex: number;
  modelAnswer?: string; // A28 - THEORY marking guide (printed only on the review copy)
  explanation?: string;
  image?: string;
  passage?: string; // A39-4 - reading passage (comprehension)
}

interface PrintExamData {
  id: string;
  title: string;
  description: string;
  subject: string;
  class: string;
  session: string;
  term: string;
  durationMinutes: number;
  questionCount: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  attemptsAllowed: number;
  theoryMode?: string; // A35 - "typed" | "on_paper" (drives the Section B wording)
  status: string;
  tenant?: { name?: string } | null;
  questions: { question: PrintQuestion }[];
}

const LETTERS = ["A", "B", "C", "D", "E", "F"];

// A39-4 - reading passage block for the printed paper (black & white: prints cleanly)
function PassageBlock({ text }: { text: string }) {
  return (
    <div className="mb-2 break-inside-avoid rounded border border-black/50 bg-black/[0.03] p-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wider">Passage</p>
      <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{text}</p>
    </div>
  );
}

function optionsOf(q: PrintQuestion): string[] {
  return Array.isArray(q.options) ? q.options.map((o) => String(o)) : [];
}

function correctIndexOf(q: PrintQuestion, optCount: number): number {
  const idx = Number(q.correctIndex) || 0;
  return Math.max(0, Math.min(Math.max(0, optCount - 1), idx));
}

function statusLabel(status: string): string {
  if (status === "DRAFT") return "DRAFT - not yet visible to students";
  if (status === "PUBLISHED") return "PUBLISHED";
  return "CLOSED";
}

export function CbtExamPrint({ examId, onClose }: { examId: string; onClose: () => void }) {
  const [data, setData] = useState<PrintExamData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showKey, setShowKey] = useState(true);
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/cbt/exams/${examId}`);
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || "Failed to load the exam");
        if (alive) setData(json.data as PrintExamData);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load the exam");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    // Escape closes the overlay (but not during print)
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { alive = false; window.removeEventListener("keydown", onKey); };
  }, [examId, onClose]);

  const questions = useMemo(
    () => (data?.questions ?? []).map((l) => l?.question).filter((q): q is PrintQuestion => !!q && typeof q.text === "string"),
    [data]
  );

  const totalMarks = useMemo(
    () => questions.reduce((s, q) => s + (Number(q.marks) || 1), 0),
    [questions]
  );

  // A35 - split the pool into the two exam sections (order preserved)
  const objectiveQuestions = useMemo(
    () => questions.filter((q) => (q.type || "").toUpperCase() !== "THEORY"),
    [questions]
  );
  const theoryQuestions = useMemo(
    () => questions.filter((q) => (q.type || "").toUpperCase() === "THEORY"),
    [questions]
  );
  const objectiveMarks = useMemo(
    () => objectiveQuestions.reduce((s, q) => s + (Number(q.marks) || 1), 0),
    [objectiveQuestions]
  );
  const theoryMarks = useMemo(
    () => theoryQuestions.reduce((s, q) => s + (Number(q.marks) || 1), 0),
    [theoryQuestions]
  );

  const perStudent =
    data && data.questionCount > 0
      ? `${data.questionCount} of ${questions.length}`
      : `all ${questions.length}`;

  const paper = data ? (
    <div
      id="cbt-print-area"
      className="mx-auto max-w-[820px] bg-white p-6 font-serif text-black shadow-xl md:p-10"
      style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
    >
    {(() => {
      // A39-4 - each unique passage prints ONCE, above the first question that
      // carries it (classic paper layout: passage, then its questions).
      const seenPassages = new Set<string>();
      return (<>
      {/* Header */}
      <div className="border-b-2 border-black pb-3 text-center">
        <p className="text-lg font-bold uppercase tracking-wide">
          {data.tenant?.name || "School"}
        </p>
        <p className="mt-1 text-sm font-semibold uppercase">
          {showKey ? "Question Paper & Answer Key - Teacher Review Copy" : "Question Paper"}
        </p>
        <p className="mt-0.5 text-xs uppercase tracking-wide text-black/70">
          Computer-Based Test - {statusLabel(data.status)}
        </p>
      </div>

      {/* Title + meta */}
      <h1 className="mt-4 text-center text-base font-bold uppercase">{data.title}</h1>
      <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-xs md:grid-cols-3">
        <p><span className="font-bold">Subject:</span> {data.subject}</p>
        <p><span className="font-bold">Class:</span> {data.class}</p>
        <p><span className="font-bold">Duration:</span> {data.durationMinutes} minutes</p>
        <p><span className="font-bold">Session:</span> {data.session}</p>
        <p><span className="font-bold">Term:</span> {data.term}</p>
        <p><span className="font-bold">Questions per student:</span> {perStudent}</p>
        <p><span className="font-bold">Total questions in pool:</span> {questions.length}</p>
        <p><span className="font-bold">Total marks:</span> {totalMarks}</p>
        <p><span className="font-bold">Section A (objective):</span> {objectiveQuestions.length} ({objectiveMarks} marks)</p>
        {theoryQuestions.length > 0 && (
          <p><span className="font-bold">Section B (theory):</span> {theoryQuestions.length} ({theoryMarks} marks)</p>
        )}
        <p><span className="font-bold">Attempts allowed:</span> {data.attemptsAllowed}</p>
      </div>

      {/* Instructions */}
      <div className="mt-4 rounded border border-black/60 p-3 text-xs leading-relaxed">
        <p className="font-bold uppercase tracking-wide">Instructions to students</p>
        {data.description && <p className="mt-1">{data.description}</p>}
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          <li>Answer {data.questionCount > 0 ? `${data.questionCount} questions` : "all questions"} - every student receives a selection of {questions.length} pool question(s).</li>
          <li>Total marks available: {totalMarks}.</li>
          {theoryQuestions.length > 0 && (
            <li>
              Section A (objective) is auto-scored by the system; Section B (theory) is graded by your teacher
              {data.theoryMode === "on_paper" ? " from your written answer sheet." : " from your typed answers."}
            </li>
          )}
          <li>The computer shuffles question order{data.shuffleOptions ? " and option order" : ""} for each student - this paper shows the unshuffled order.</li>
          <li>Time allowed: {data.durationMinutes} minutes. The timer pauses if you log out, and resumes when you return.</li>
        </ul>
      </div>

      {/* SECTION A - objective (auto-scored) */}
      {objectiveQuestions.length > 0 && (
        <div className="mt-5">
          <div className="border-y-2 border-black py-1.5 text-center">
            <p className="text-sm font-bold uppercase tracking-wide">Section A - Objective Questions</p>
            <p className="text-[11px] text-black/70">
              {objectiveQuestions.length} question(s) | {objectiveMarks} marks | Choose the correct option for each question.
            </p>
          </div>
          <ol className="mt-4 space-y-5">
            {objectiveQuestions.map((q, i) => {
              const opts = optionsOf(q);
              const correct = correctIndexOf(q, opts.length);
              const isTrueFalse = (q.type || "").toUpperCase() === "TRUE_FALSE";
              // A39-4 - the passage prints once, above the first question carrying it
              const passage = q.passage || "";
              const showPassage = passage !== "" && !seenPassages.has(passage);
              if (showPassage) seenPassages.add(passage);
              return (
                <li key={q.id} className="break-inside-avoid">
                  {showPassage && <PassageBlock text={passage} />}
                  <p className="whitespace-pre-wrap text-sm font-medium leading-relaxed">
                    <span className="font-bold">{i + 1}. </span>
                    {q.text}
                    {(Number(q.marks) || 1) !== 1 && (
                      <span className="ml-1 text-xs font-normal text-black/70">({q.marks} marks)</span>
                    )}
                    {isTrueFalse && <span className="ml-1 text-[10px] uppercase text-black/50">[True/False]</span>}
                  </p>
                  {q.image && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={q.image} alt={`Question ${i + 1} illustration`} className="mt-2 max-h-48 max-w-full" />
                  )}
                  <div className="mt-1.5 grid gap-x-6 gap-y-1 pl-4 sm:grid-cols-2">
                    {opts.map((opt, oi) => {
                      const isCorrect = showKey && oi === correct;
                      return (
                        <p key={oi} className={`text-sm leading-snug ${isCorrect ? "font-bold" : ""}`}>
                          <span className="font-semibold">{LETTERS[oi] || String(oi + 1)}. </span>
                          <span className="whitespace-pre-wrap">{opt}</span>
                          {isCorrect && (
                            <span className="ml-2 inline-block rounded bg-black px-1.5 py-px align-middle text-[9px] font-bold uppercase tracking-wider text-white print:font-bold">
                              Correct
                            </span>
                          )}
                        </p>
                      );
                    })}
                  </div>
                  {showKey && q.explanation && (
                    <p className="mt-1 pl-4 text-xs italic leading-snug text-black/75">
                      <span className="font-semibold not-italic">Explanation: </span>
                      {q.explanation}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {/* SECTION B - theory (teacher-marked) */}
      {theoryQuestions.length > 0 && (
        <div className="mt-8">
          <div className="border-y-2 border-black py-1.5 text-center">
            <p className="text-sm font-bold uppercase tracking-wide">Section B - Theory Questions</p>
            <p className="text-[11px] text-black/70">
              {theoryQuestions.length} question(s) | {theoryMarks} marks |
              {data.theoryMode === "on_paper"
                ? " Write your answers on the answer sheet provided."
                : " Type your answers in the test portal."}
            </p>
          </div>
          <ol className="mt-4 space-y-5">
            {theoryQuestions.map((q, i) => (
              <li key={q.id} className="break-inside-avoid">
                {(() => {
                  // A39-4 - same once-per-passage rule for Section B
                  const passage = q.passage || "";
                  const showPassage = passage !== "" && !seenPassages.has(passage);
                  if (showPassage) seenPassages.add(passage);
                  return showPassage ? <PassageBlock text={passage} /> : null;
                })()}
                <p className="whitespace-pre-wrap text-sm font-medium leading-relaxed">
                  <span className="font-bold">{i + 1}. </span>
                  {q.text}
                  <span className="ml-1 text-xs font-normal text-black/70">({q.marks} marks)</span>
                </p>
                {q.image && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={q.image} alt={`Question ${i + 1} illustration`} className="mt-2 max-h-48 max-w-full" />
                )}
                {showKey ? (
                  <div className="mt-1.5 ml-4 rounded border border-black/50 p-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider">Marking guide / expected answer</p>
                    <p className="mt-1 whitespace-pre-wrap text-xs leading-snug text-black/80">
                      {q.modelAnswer || "(no marking guide set - grade on merit)"}
                    </p>
                  </div>
                ) : (
                  <p className="mt-1.5 ml-4 text-xs italic text-black/50">
                    (Answer {data.theoryMode === "on_paper" ? "on paper" : "in the portal"} - graded manually by the teacher.)
                  </p>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Answer key - split by section */}
      {showKey && objectiveQuestions.length > 0 && (
        <div className="mt-8 break-inside-avoid border-t-2 border-black pt-3">
          <p className="text-sm font-bold uppercase tracking-wide">Answer key - Section A (Objective)</p>
          <div className="mt-2 grid grid-cols-4 gap-1 text-xs sm:grid-cols-6 md:grid-cols-8">
            {objectiveQuestions.map((q, i) => {
              const opts = optionsOf(q);
              const correct = correctIndexOf(q, opts.length);
              return (
                <p key={q.id} className="rounded border border-black/40 px-1 py-0.5 text-center">
                  <span className="font-semibold">{i + 1}.</span> {LETTERS[correct] || "-"}
                </p>
              );
            })}
          </div>
        </div>
      )}
      {showKey && theoryQuestions.length > 0 && (
        <div className="mt-4 break-inside-avoid border-t border-black/40 pt-3">
          <p className="text-sm font-bold uppercase tracking-wide">Section B (Theory)</p>
          <p className="mt-1 text-xs text-black/70">
            {theoryQuestions.length} theory question(s) | {theoryMarks} marks in total - graded manually by the subject teacher using the marking guides printed with the questions.
          </p>
        </div>
      )}
      {showKey && questions.length > 0 && (
        <p className="mt-3 text-center text-[10px] uppercase tracking-wide text-black/60">
          Review copy with answers - keep away from students
        </p>
      )}

      <p className="mt-6 border-t border-black/30 pt-2 text-center text-[10px] text-black/60">
        {data.tenant?.name || "School"} | printed {new Date().toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" })} | Chyksys CBT
      </p>
      </>
      );
      })()}
    </div>
  ) : null;

  if (!mounted) return null;

  return createPortal(
    <>
      {/* Print CSS - only the paper prints, and it flows across pages */}
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #cbt-print-area, #cbt-print-area * { visibility: visible !important; }
          #cbt-print-overlay {
            position: static !important;
            overflow: visible !important;
            background: #fff !important;
            padding: 0 !important;
            backdrop-filter: none !important;
          }
          #cbt-print-toolbar { display: none !important; }
          #cbt-print-area {
            position: static !important;
            max-width: none !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            box-shadow: none !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
        }
        @page { size: A4; margin: 12mm; }
      `}</style>

      <div
        id="cbt-print-overlay"
        className="fixed inset-0 z-[80] overflow-y-auto bg-slate-300/95 p-3 backdrop-blur-sm md:p-6"
      >
        {/* Toolbar */}
        <div
          id="cbt-print-toolbar"
          className="sticky top-0 z-10 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3 shadow-sm"
        >
          <div>
            <p className="text-sm font-semibold">Print question paper</p>
            <p className="text-xs text-muted-foreground">
              Let the subject teacher vet the questions (and answers) before the exam goes live.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 rounded-lg border bg-slate-50 px-3 py-1.5">
              <Switch id="cbt-print-key" checked={showKey} onCheckedChange={setShowKey} />
              <Label htmlFor="cbt-print-key" className="cursor-pointer text-xs font-medium">
                Include answer key
              </Label>
            </div>
            <Button size="sm" onClick={() => window.print()}>
              <Printer className="size-4" /> Print
            </Button>
            <Button size="sm" variant="outline" onClick={onClose}>
              <X className="size-4" /> Close
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border bg-white py-24 text-sm text-muted-foreground shadow-sm">
            <Loader2 className="size-4 animate-spin" /> Preparing the paper...
          </div>
        ) : error ? (
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-xl border bg-white py-16 text-center shadow-sm">
            <AlertTriangle className="size-8 text-amber-500" />
            <p className="px-6 text-sm text-muted-foreground">{error}</p>
            <Button size="sm" variant="outline" onClick={onClose}>Close</Button>
          </div>
        ) : (
          paper
        )}
      </div>
    </>,
    document.body
  );
}
