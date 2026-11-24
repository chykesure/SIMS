// src/lib/cbt.ts
// Shared helpers for the CBT engine - paper assembly, grading, validation.
// SECURITY MODEL:
//   - `paper` (served to students) NEVER contains correct answers.
//   - `answerKey` (server-only) holds correctIndex + marks per question.
//   - Timer is a server-tracked pausable countdown (remainingSeconds) that only
//     runs between confirmed pings - logout / network loss pauses it; the client
//     timer is cosmetic.

import { db } from "@/lib/db";
import type { CbtAnswer, CbtAttempt, CbtExam, Prisma } from "@prisma/client";

// ============================================================
// RESULTS SYNC - pipe graded CBT scores into ExamScore so they
// appear on the broadsheet / report card automatically.
// The target column + max mark come from School Settings
// (CA Assessment settings): CA1 -> firstCa, CA2 -> secondCa,
// CA3 -> thirdCa, EXAM -> exam.
// ============================================================

export function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

export function getUserId(request: Request): string {
  return request.headers.get("x-user-id") || "";
}

/** Roles allowed to manage the question bank & exams */
export function isStaffRole(role: string): boolean {
  const r = (role || "").toUpperCase();
  return ["ADMIN", "TEACHER", "CLASS_TEACHER", "SUBJECT_TEACHER", "STAFF", "PRINCIPAL"].includes(r);
}

/** Fisher-Yates shuffle (returns a new array) */
export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export interface PaperItem {
  id: string;
  text: string;
  type: string; // "MCQ" | "TRUE_FALSE" | "THEORY"
  options: string[]; // THEORY -> [] (answered with typed text)
  marks: number;
  image?: string; // optional diagram / equation image (e.g. maths drawings)
  passage?: string; // A39-4 - reading passage (comprehension): shown above the question
}

export type AnswerKey = Record<string, { correctIndex: number; marks: number; modelAnswer?: string }>;

/**
 * Build a per-student paper from the exam's linked questions.
 * Applies: question shuffle, questionCount slice, option shuffle.
 * The answerKey maps questionId -> { correctIndex, marks } (post-shuffle options).
 * A28 - THEORY questions carry their marking guide in the SERVER-ONLY answerKey
 * (modelAnswer) and never in the paper the student receives.
 * A31 - Theory Paper Mode ("on_paper" exams): shuffling and the questionCount
 * slice apply to OBJECTIVES only. Every THEORY question is always included, in
 * exam order, so every student sees the IDENTICAL Section B - the teacher can
 * grade one class-wide answer script. Objectives always come first (Section A),
 * theory last (Section B) in both modes.
 */
export function buildPaper(
  exam: CbtExam,
  questions: { id: string; text: string; type: string; options: unknown; correctIndex: number; marks: number; image?: string; modelAnswer?: string; passage?: string }[]
): { paper: PaperItem[]; answerKey: AnswerKey } {
  // Cast keeps this file compiling even before `prisma generate` picks up the
  // new theoryMode column - older clients just read undefined (= "typed").
  const onPaper = (exam as unknown as { theoryMode?: string }).theoryMode === "on_paper";

  let objPool = [...questions];
  let theoryPool: typeof questions = [];

  if (onPaper) {
    theoryPool = objPool.filter((q) => (q.type || "").toUpperCase() === "THEORY");
    objPool = objPool.filter((q) => (q.type || "").toUpperCase() !== "THEORY");
  }

  if (exam.shuffleQuestions) objPool = shuffle(objPool);
  if (exam.questionCount > 0 && exam.questionCount < objPool.length) {
    objPool = objPool.slice(0, exam.questionCount);
  }

  // Fixed order: Section A (objectives) -> Section B (theory). In "typed" mode
  // theoryPool stays empty, so the pool behaves exactly like the legacy mixer.
  const pool = [...objPool, ...theoryPool];

  const paper: PaperItem[] = [];
  const answerKey: AnswerKey = {};

  for (const q of pool) {
    const isTheory = (q.type || "").toUpperCase() === "THEORY";
    let options: string[] = isTheory ? [] : Array.isArray(q.options) ? (q.options as string[]) : [];
    let correctIndex = q.correctIndex;

    if (!isTheory && exam.shuffleOptions && options.length > 1) {
      const indexed = options.map((opt, idx) => ({ opt, idx }));
      const mixed = shuffle(indexed);
      options = mixed.map((m) => m.opt);
      correctIndex = mixed.findIndex((m) => m.idx === q.correctIndex);
    }

    paper.push({
      id: q.id,
      text: q.text,
      type: q.type,
      options,
      marks: q.marks,
      image: q.image || undefined,
      passage: q.passage || undefined, // A39-4
    });
    answerKey[q.id] = {
      correctIndex,
      marks: q.marks,
      ...(isTheory ? { modelAnswer: q.modelAnswer || "" } : {}),
    };
  }

  return { paper, answerKey };
}

export interface GradedQuestion {
  questionId: string;
  selectedIndex: number;
  correctIndex: number;
  isCorrect: boolean;
  marksAwarded: number;
  marksAvailable: number;
  theory: boolean; // A28 - theory questions are graded manually by the teacher
}

export interface GradeResult {
  score: number; // auto-graded objectives score only
  totalMarks: number; // full paper total (objectives + theory)
  objTotal: number; // marks available from auto-gradable questions
  theoryTotal: number; // marks available from theory questions (0 = no theory)
  percentage: number;
  perQuestion: GradedQuestion[];
}

/**
 * Grade saved answers against the server-only answer key.
 * A28 - THEORY questions are NEVER auto-graded: they are flagged for the
 * teacher's manual grading step. `score` therefore contains objectives marks only.
 */
export function gradeAnswers(paper: PaperItem[], answerKey: AnswerKey, answers: CbtAnswer[]): GradeResult {
  let score = 0;
  let objTotal = 0;
  let theoryTotal = 0;

  const byQuestion = new Map(answers.map((a) => [a.questionId, a]));
  const perQuestion: GradedQuestion[] = paper.map((p) => {
    const isTheory = (p.type || "").toUpperCase() === "THEORY";
    if (isTheory) theoryTotal += p.marks || 0;
    else objTotal += p.marks || 0;

    const key = answerKey[p.id];
    const saved = byQuestion.get(p.id);
    const selectedIndex = saved ? saved.selectedIndex : -1;

    if (isTheory) {
      // Manual grading - awarded marks stay untouched here (teacher sets them later)
      return {
        questionId: p.id,
        selectedIndex,
        correctIndex: -1,
        isCorrect: false,
        marksAwarded: saved ? saved.marksAwarded : 0,
        marksAvailable: p.marks,
        theory: true,
      };
    }

    const isCorrect = !!key && selectedIndex === key.correctIndex;
    const marksAwarded = isCorrect ? key.marks : 0;
    score += marksAwarded;
    return {
      questionId: p.id,
      selectedIndex,
      correctIndex: key ? key.correctIndex : -1,
      isCorrect,
      marksAwarded,
      marksAvailable: p.marks,
      theory: false,
    };
  });

  const totalMarks = objTotal + theoryTotal;
  return {
    score,
    totalMarks,
    objTotal,
    theoryTotal,
    percentage: totalMarks > 0 ? Math.round((score / totalMarks) * 1000) / 10 : 0,
    perQuestion,
  };
}

/** Parse + validate paper/answerKey JSON columns defensively */
export function parsePaper(raw: Prisma.JsonValue): PaperItem[] {
  if (!Array.isArray(raw)) return [];
  return raw as unknown as PaperItem[];
}

export function parseAnswerKey(raw: Prisma.JsonValue): AnswerKey {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as AnswerKey;
}

/**
 * Grade an attempt and mark it SUBMITTED (idempotent).
 * Used by the submit endpoint and by auto-close when the pausable clock runs out.
 * NOTE: scores are NOT auto-pushed into the results sheet here - teachers transfer
 * them manually via the "Push scores to Results" button (Submissions tab).
 *
 * A28 - papers with THEORY questions stay "awaiting theory grading":
 * score/totalMarks hold the OBJECTIVES part only until a teacher grades the
 * theory (theoryAwarded = null until then). The push-to-results gate blocks
 * pending attempts, so results only ever contain fully graded papers.
 */
export async function finalizeAttempt(
  attemptId: string,
  tenantId: string,
  auto: boolean
): Promise<FinalizeResult> {
  const attempt = await db.cbtAttempt.findFirst({
    where: { id: attemptId, tenantId },
    include: { answers: true },
  });
  if (!attempt) return { ok: false, message: "Attempt not found" };
  if (attempt.status === "SUBMITTED") {
    const theoryTotal = theoryTotalOf(parsePaper(attempt.paper));
    return finalizeOk(attempt, theoryTotal);
  }

  const grade = gradeAnswers(parsePaper(attempt.paper), parseAnswerKey(attempt.answerKey), attempt.answers);

  // A28 - while theory is ungraded, score/totalMarks describe the objectives
  // portion only, so every percentage shown is correct for what is graded.
  const hasTheory = grade.theoryTotal > 0;
  const storedScore = grade.score;
  const storedTotal = hasTheory ? grade.objTotal : grade.totalMarks;

  await db.$transaction([
    ...grade.perQuestion.map((q) =>
      db.cbtAnswer.updateMany({
        where: { attemptId, questionId: q.questionId },
        data: { isCorrect: q.isCorrect, marksAwarded: q.marksAwarded },
      })
    ),
    db.cbtAttempt.update({
      where: { id: attemptId },
      data: {
        status: "SUBMITTED",
        submittedAt: new Date(),
        autoSubmitted: auto,
        score: storedScore,
        totalMarks: storedTotal,
        theoryAwarded: hasTheory ? null : 0,
      },
    }),
  ]);

  return {
    ok: true,
    score: storedScore,
    totalMarks: storedTotal,
    percentage: storedTotal > 0 ? Math.round((storedScore / storedTotal) * 1000) / 10 : 0,
    theoryTotal: grade.theoryTotal,
    theoryPending: hasTheory,
  };
}

/** Sum of THEORY marks inside a paper (0 = no theory) */
export function theoryTotalOf(paper: PaperItem[]): number {
  return paper.reduce((s, p) => (((p.type || "").toUpperCase() === "THEORY") ? s + (p.marks || 0) : s), 0);
}

/** Shape a submitted attempt's stored values into the standard result object */
function finalizeOk(
  attempt: { score: number; totalMarks: number; theoryAwarded: number | null },
  theoryTotal: number
): FinalizeResult {
  const pending = theoryTotal > 0 && attempt.theoryAwarded === null;
  return {
    ok: true,
    score: attempt.score,
    totalMarks: attempt.totalMarks,
    percentage: attempt.totalMarks > 0 ? Math.round((attempt.score / attempt.totalMarks) * 1000) / 10 : 0,
    theoryTotal,
    theoryPending: pending,
  };
}

export interface FinalizeResult {
  ok: boolean;
  message?: string;
  score?: number;
  totalMarks?: number;
  percentage?: number;
  theoryTotal?: number;
  theoryPending?: boolean;
}

// ============================================================
// PAUSABLE EXAM CLOCK
// The clock only runs while the student is connected: each
// confirmed ping (answer save / heartbeat / resume) subtracts
// the time elapsed since the previous confirmed ping. Logout,
// tab close or a dropped network therefore pauses the countdown
// automatically - on re-login the student continues exactly
// where they stopped. The exam window (exam.endsAt) remains the
// hard cap: once it passes, any in-progress attempt is closed.
// ============================================================

export interface TickResult {
  expired: boolean; // true -> attempt was just auto-finalized (time up or window closed)
  remainingSeconds: number;
  status: "IN_PROGRESS" | "SUBMITTED";
  score?: number;
  totalMarks?: number;
  percentage?: number;
  theoryTotal?: number; // A28 - theory marks in the paper (0 = none)
  theoryPending?: boolean; // A28 - true when theory still needs teacher grading
}

/**
 * Advance the pausable clock of an attempt.
 * - SUBMITTED attempts are a no-op (returns the stored result).
 * - Legacy attempts (created before the pausable clock) are adopted from deadlineAt.
 * - Time up or exam window closed -> auto-finalize (idempotent).
 * - Otherwise: subtract elapsed time since the last confirmed ping. The update is
 *   optimistic-locked on lastActiveAt so a heartbeat racing an answer-save can
 *   never subtract the same interval twice.
 */
export async function tickAttempt(
  attempt: Pick<
    CbtAttempt,
    "id" | "tenantId" | "status" | "remainingSeconds" | "lastActiveAt" | "startedAt" | "deadlineAt" | "score" | "totalMarks" | "paper" | "theoryAwarded"
  >,
  examEndsAt: Date,
  now: Date = new Date()
): Promise<TickResult> {
  if (attempt.status === "SUBMITTED") {
    const percentage = attempt.totalMarks > 0 ? Math.round((attempt.score / attempt.totalMarks) * 1000) / 10 : 0;
    const tTotal = theoryTotalOf(parsePaper(attempt.paper));
    return {
      expired: false,
      remainingSeconds: 0,
      status: "SUBMITTED",
      score: attempt.score,
      totalMarks: attempt.totalMarks,
      percentage,
      theoryTotal: tTotal,
      theoryPending: tTotal > 0 && attempt.theoryAwarded === null,
    };
  }

  let remaining = attempt.remainingSeconds || 0;
  let lastActive = attempt.lastActiveAt ?? attempt.startedAt;

  if (remaining <= 0 && attempt.deadlineAt) {
    // Legacy attempt from before the pausable clock - adopt what was left of the absolute deadline
    remaining = Math.floor((attempt.deadlineAt.getTime() - now.getTime()) / 1000);
  }

  const windowClosed = now.getTime() > examEndsAt.getTime();
  // A38 - OUTAGE GRACE: the clock is only meant to run while the student is
  // connected (it deducts between confirmed pings). Before this fix a network
  // outage was charged in FULL on the next successful ping: a student who
  // paused at 8:00 during a 3-minute drop came back to 5:00. Now a gap longer
  // than the heartbeat window is treated as a disconnection and at most
  // HEARTBEAT_GRACE_SECONDS is charged no matter how long the outage lasted -
  // the countdown effectively pauses while offline. The exam window (endsAt)
  // remains the absolute backstop for the whole cohort.
  const HEARTBEAT_GRACE_SECONDS = 60; // heartbeat fires every 20s; 60s absorbs normal jitter
  const rawElapsed = Math.max(0, Math.floor((now.getTime() - lastActive.getTime()) / 1000));
  const elapsed = Math.min(rawElapsed, HEARTBEAT_GRACE_SECONDS);
  remaining = remaining - elapsed;

  if (remaining <= 0 || windowClosed) {
    const result = await finalizeAttempt(attempt.id, attempt.tenantId, true);
    if (!result.ok) {
      // Grading hiccup - leave the attempt open and report the current clock
      return { expired: false, remainingSeconds: Math.max(0, remaining), status: "IN_PROGRESS" };
    }
    return {
      expired: true,
      remainingSeconds: 0,
      status: "SUBMITTED",
      score: result.score,
      totalMarks: result.totalMarks,
      percentage: result.percentage,
      theoryTotal: result.theoryTotal,
      theoryPending: result.theoryPending,
    };
  }

  const clamped = Math.floor(remaining);
  await db.cbtAttempt.updateMany({
    where: { id: attempt.id, status: "IN_PROGRESS", lastActiveAt: lastActive },
    data: { remainingSeconds: clamped, lastActiveAt: now },
  });

  return { expired: false, remainingSeconds: clamped, status: "IN_PROGRESS" };
}

export type AssessmentKey = "CA1" | "CA2" | "CA3" | "EXAM";

export interface AssessmentTarget {
  key: AssessmentKey;
  field: "firstCa" | "secondCa" | "thirdCa" | "exam";
  max: number;
  label: string;
}

/**
 * Map an exam's assessmentType to the ExamScore column + configured max mark.
 * Returns null when the exam is not linked to results (practice test) or the
 * type is unknown / disabled (e.g. CA3 when the school uses only 2 CAs).
 */
export function resolveAssessmentTarget(
  assessmentType: string,
  settings: { caCount: number; ca1Max: number; ca2Max: number; ca3Max: number; ca1Label: string; ca2Label: string; ca3Label: string; examMax: number; examLabel: string } | null
): AssessmentTarget | null {
  const s = settings ?? { caCount: 2, ca1Max: 15, ca2Max: 15, ca3Max: 10, ca1Label: "1st CA", ca2Label: "2nd CA", ca3Label: "3rd CA", examMax: 60, examLabel: "Exam" };
  switch ((assessmentType || "").toUpperCase()) {
    case "CA1":
      return { key: "CA1", field: "firstCa", max: s.ca1Max, label: s.ca1Label };
    case "CA2":
      return { key: "CA2", field: "secondCa", max: s.ca2Max, label: s.ca2Label };
    case "CA3":
      if (s.caCount < 3) return null;
      return { key: "CA3", field: "thirdCa", max: s.ca3Max, label: s.ca3Label };
    case "EXAM":
      return { key: "EXAM", field: "exam", max: s.examMax, label: s.examLabel };
    default:
      return null;
  }
}

/** Load the tenant's CA Assessment settings (creates nothing - falls back to defaults) */
export async function loadAssessmentSettings(tenantId: string) {
  try {
    const settings = await db.schoolSettings.findFirst({ where: { tenantId } });
    return settings;
  } catch {
    return null;
  }
}

/** Rescale a raw CBT score (score/totalMarks) into the configured assessment max - 1 decimal place */
export function scaleScore(score: number, totalMarks: number, max: number): number {
  if (totalMarks <= 0 || max <= 0) return 0;
  return Math.round((score / totalMarks) * max * 10) / 10;
}

async function upsertExamScore(
  exam: { tenantId: string; session: string; term: string; class: string; subject: string },
  target: AssessmentTarget,
  studentName: string,
  score: number,
  totalMarks: number
): Promise<{ synced: boolean; scaled: number }> {
  const scaled = scaleScore(score, totalMarks, target.max);

  // Case-insensitive match on fullname - mirrors how the results engine
  // normalizes student names when grouping.
  const existing = await db.examScore.findFirst({
    where: {
      tenantId: exam.tenantId,
      session: exam.session,
      class: exam.class,
      term: exam.term,
      subject: { equals: exam.subject, mode: "insensitive" },
      fullname: { equals: studentName, mode: "insensitive" },
    },
  });

  if (existing) {
    const current = Number(existing[target.field] ?? 0);
    if (scaled <= current) return { synced: false, scaled }; // keep the better score
    const merged = {
      firstCa: Number(existing.firstCa ?? 0),
      secondCa: Number(existing.secondCa ?? 0),
      thirdCa: Number(existing.thirdCa ?? 0),
      exam: Number(existing.exam ?? 0),
      [target.field]: scaled,
    };
    const total = merged.firstCa + merged.secondCa + merged.thirdCa + merged.exam;
    await db.examScore.update({
      where: { id: existing.id },
      data: { [target.field]: scaled, total } as Prisma.ExamScoreUncheckedUpdateInput,
    });
    return { synced: true, scaled };
  }

  const create: Record<string, unknown> = {
    tenantId: exam.tenantId,
    session: exam.session,
    class: exam.class,
    term: exam.term,
    fullname: studentName,
    subject: exam.subject,
    total: scaled,
  };
  create[target.field] = scaled;
  await db.examScore.create({ data: create as Prisma.ExamScoreUncheckedCreateInput });
  return { synced: true, scaled };
}

/**
 * Push every submitted attempt's best score for an exam into ExamScore.
 * This is the ONLY path scores take into the results sheet - a deliberate
 * manual trigger ("Push scores to Results" in the Submissions tab) so
 * teachers control exactly when grades land on the report card.
 */
export async function syncExamScoresToResults(
  tenantId: string,
  examId: string
): Promise<{ ok: boolean; message: string; syncedCount?: number; scaledByStudent?: Record<string, number> }> {
  const exam = await db.cbtExam.findFirst({
    where: { id: examId, tenantId },
    select: { id: true, title: true, tenantId: true, assessmentType: true, session: true, term: true, class: true, subject: true },
  });
  if (!exam) return { ok: false, message: "Exam not found" };
  if (!exam.assessmentType) {
    return { ok: false, message: "This exam is not linked to an assessment type - edit the exam and pick one (1st CA, 2nd CA, Exam...) first" };
  }

  const settings = await loadAssessmentSettings(tenantId);
  const target = resolveAssessmentTarget(exam.assessmentType, settings);
  if (!target) {
    return { ok: false, message: "The linked assessment type is not available in your CA Assessment settings" };
  }

  const attempts = await db.cbtAttempt.findMany({
    where: { tenantId, examId, status: "SUBMITTED" },
    select: { studentId: true, studentName: true, score: true, totalMarks: true, attemptNo: true, theoryAwarded: true, paper: true },
  });
  if (attempts.length === 0) {
    return { ok: false, message: "No submitted attempts to push yet" };
  }

  // A28 - attempts whose theory part is still ungraded can NEVER be pushed:
  // the results sheet only ever receives fully graded papers.
  const graded = attempts.filter(
    (a) => !(theoryTotalOf(parsePaper(a.paper)) > 0 && a.theoryAwarded === null)
  );
  const pendingStudents = new Set<string>();
  if (graded.length !== attempts.length) {
    const gradedStudents = new Set(graded.map((a) => a.studentId));
    for (const a of attempts) {
      if (!gradedStudents.has(a.studentId)) pendingStudents.add(a.studentName || a.studentId);
    }
  }
  if (graded.length === 0) {
    return {
      ok: false,
      message: `No pushable attempts yet - ${pendingStudents.size} student(s) are still waiting for their theory part to be graded first.`,
    };
  }

  // Best attempt per student (highest raw score; tie -> latest attempt)
  const best = new Map<string, { studentName: string; score: number; totalMarks: number; attemptNo: number }>();
  for (const a of graded) {
    const cur = best.get(a.studentId);
    if (!cur || a.score > cur.score || (a.score === cur.score && a.attemptNo > cur.attemptNo)) {
      best.set(a.studentId, { studentName: a.studentName, score: a.score, totalMarks: a.totalMarks, attemptNo: a.attemptNo });
    }
  }

  let syncedCount = 0;
  const scaledByStudent: Record<string, number> = {};
  for (const [studentId, a] of best) {
    const r = await upsertExamScore(exam, target, a.studentName, a.score, a.totalMarks);
    scaledByStudent[a.studentName || studentId] = r.scaled;
    if (r.synced) syncedCount++;
  }

  const pendingNote = pendingStudents.size > 0
    ? ` - ${pendingStudents.size} student(s) skipped until you grade their theory: ${Array.from(pendingStudents).slice(0, 6).join(", ")}${pendingStudents.size > 6 ? "..." : ""}`
    : "";

  return {
    ok: true,
    message: `Scores pushed to results - ${syncedCount} updated, ${best.size - syncedCount} already up to date (${target.label}, out of ${target.max})${pendingNote}`,
    syncedCount,
    scaledByStudent,
  };
}

export interface StudentAuth {
  userId: string;
  studentId: string;
  studentClass: string;
  studentName: string;
}

/** Authenticate a student-portal request: returns student record or an error response */
export async function requireStudent(
  request: Request
): Promise<{ ok: true; student: NonNullable<Awaited<ReturnType<typeof findStudent>>> } | { ok: false; status: number; message: string }> {
  const tenantId = getTenantId(request);
  const userId = getUserId(request);

  if (!tenantId) return { ok: false, status: 400, message: "Tenant ID required" };
  if (!userId) return { ok: false, status: 401, message: "Not authenticated" };

  const user = await db.user.findFirst({ where: { id: userId, tenantId } });
  if (!user) return { ok: false, status: 404, message: "User not found" };
  if ((user.role || "").toUpperCase() !== "STUDENT" || !user.studentId) {
    return { ok: false, status: 403, message: "Access denied. Not a student account." };
  }

  const student = await findStudent(tenantId, user.studentId);
  if (!student) return { ok: false, status: 404, message: "Student record not found" };

  // A30-B2 - Portal Access gate: a student switched off by the admin is
  // locked out of every student-portal API immediately (even mid-session).
  if ((student as { portalAccess?: string }).portalAccess === "blocked") {
    return {
      ok: false,
      status: 403,
      message: "Your portal access has been disabled by your school. Please contact the school administrator.",
    };
  }

  return { ok: true, student };
}

async function findStudent(tenantId: string, studentId: string) {
  return db.student.findFirst({ where: { id: studentId, tenantId } });
}

// --- A27 - department -> subject scoping (students) -------------------------
// Students carry a Department (Student.department: "Science" | "Art" |
// "Commerce" | "" = None / junior students). Subjects carry the same tag
// (Subject.department, "" = offered to EVERY department - English, Maths...).
// A senior student should only sit exams for subjects in their department,
// plus general subjects. Subjects that are not registered in the Subject
// table at all stay visible to everyone, so nothing silently disappears
// while a school has not finished tagging its subjects.

export function normSubjectKey(s: string): string {
  return (s || "").toLowerCase().replace(/\s+/g, " ").trim();
}

export interface DepartmentScope {
  /** true when the student has a department set - scoping applies */
  scoped: boolean;
  /** normalized subject names the student MAY see (tagged with their department + general) */
  allowed: Set<string>;
  /** normalized names of every subject on record for the school */
  registered: Set<string>;
  /** the student's department exactly as stored */
  department: string;
}

export async function loadDepartmentScope(tenantId: string, department: string): Promise<DepartmentScope> {
  const registered = new Set<string>();
  const allowed = new Set<string>();
  const dept = normSubjectKey(department);
  const scoped = !!dept;
  if (scoped) {
    const subjects = await db.subject.findMany({
      where: { tenantId },
      select: { name: true, department: true },
    });
    for (const s of subjects) {
      const key = normSubjectKey(s.name);
      if (!key) continue;
      registered.add(key);
      if (!s.department || normSubjectKey(s.department) === dept) allowed.add(key);
    }
  }
  return { scoped, allowed, registered, department: department || "" };
}

/** Is one exam subject inside this student's department scope? Unknown subjects pass. */
export function subjectInScope(scope: DepartmentScope, examSubject: string): boolean {
  if (!scope.scoped) return true;
  const key = normSubjectKey(examSubject);
  if (!scope.registered.has(key)) return true; // not in the Subject table -> visible to everyone
  return scope.allowed.has(key);
}

export function jsonError(message: string, status = 400) {
  return Response.json({ success: false, message }, { status });
}