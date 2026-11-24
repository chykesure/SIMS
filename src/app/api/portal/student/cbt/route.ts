// src/app/api/portal/student/cbt/route.ts
// Student portal — CBT overview: available / upcoming / completed exams for the student's class
// A27: department-based subject scoping — a senior student (Science / Art /
// Commerce) only sees exams for subjects tagged with their department, plus
// general subjects (subjects with no department tag, e.g. English, Maths).
// A28: papers containing THEORY questions show "grading in progress" until the
// teacher marks the theory part — no percentage is revealed before then.
// Scores are only included when the exam's showResultToStudent setting is ON.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireStudent, loadDepartmentScope, subjectInScope, parsePaper, theoryTotalOf } from "@/lib/cbt";

console.log(">>> [CBT-PROOF] portal/student/cbt/route.ts — A27 loaded <<<");

export async function GET(request: Request) {
  try {
    const auth = await requireStudent(request);
    if (!auth.ok) {
      return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
    }
    const { student } = auth;
    const now = new Date();

    // A27 — resolve the student's department → allowed subjects (no-op when no department)
    const scope = await loadDepartmentScope(student.tenantId, student.department);

    // Published exams for the student's class, current window or future, plus recently-ended ones.
    // A39-1 - INDIVIDUAL-mode exams are fetched regardless of their global
    // window: visibility is decided by the student's own sitting below.
    const exams = await db.cbtExam.findMany({
      where: {
        tenantId: student.tenantId,
        status: "PUBLISHED",
        class: student.class,
        OR: [
          { endsAt: { gte: new Date(now.getTime() - 1000 * 60 * 60 * 24 * 30) } }, // keep 30 days of history
          { releaseMode: "INDIVIDUAL" },
        ],
      },
      orderBy: { startsAt: "asc" },
      include: {
        attempts: { where: { studentId: student.id }, orderBy: { attemptNo: "desc" } },
      },
    });

    // A39-1 - the student's own sittings decide when an INDIVIDUAL-mode exam
    // is visible/enterable. A student with no sitting never sees the exam.
    const sittings = await db.cbtExamSitting.findMany({
      where: { tenantId: student.tenantId, studentId: student.id },
    });
    const sittingByExam = new Map(sittings.map((s) => [s.examId, s]));
    const historyCutoff = new Date(now.getTime() - 1000 * 60 * 60 * 24 * 30);

    const effectiveWindow = (exam: (typeof exams)[number]) => {
      const sitting = exam.releaseMode === "INDIVIDUAL" ? sittingByExam.get(exam.id) : undefined;
      return {
        sitting,
        startsAt: sitting ? sitting.startsAt : exam.startsAt,
        endsAt: sitting ? sitting.endsAt : exam.endsAt,
      };
    };

    // A27 - keep only exams whose subject is inside the student's department
    // scope, plus the A39-1 individual-release rules and 30-day history.
    const visible = exams.filter((e) => {
      if (!subjectInScope(scope, e.subject)) return false;
      const eff = effectiveWindow(e);
      if (e.releaseMode === "INDIVIDUAL" && !eff.sitting) return false;
      if (eff.endsAt < historyCutoff) return false;
      return true;
    });
    const hiddenCount = exams.length - visible.length;

    let filterNote = "";
    if (scope.scoped) {
      if (scope.allowed.size > 0) {
        filterNote =
          `You are in the ${scope.department} department — showing tests for ${scope.department} subjects ` +
          `and general subjects${hiddenCount > 0 ? `. ${hiddenCount} test(s) for other departments are hidden` : ""}.`;
      } else {
        filterNote =
          `Your department is "${scope.department}" but no subjects are tagged with it yet. ` +
          `Ask the school admin to tag your subjects with a department (Subjects → Edit → Department) — ` +
          `until then most tests will stay hidden from you.`;
      }
    }

    const shaped = visible.map((exam) => {
      const submitted = exam.attempts.filter((a) => a.status === "SUBMITTED");
      const inProgress = exam.attempts.find((a) => a.status === "IN_PROGRESS");

      // A28 — theory grading state across this student's submitted attempts
      const theoryPending = submitted.some(
        (a) => theoryTotalOf(parsePaper(a.paper)) > 0 && a.theoryAwarded === null
      );
      // Only fully graded attempts reveal a percentage
      const fullyGraded = submitted.filter(
        (a) => !(theoryTotalOf(parsePaper(a.paper)) > 0 && a.theoryAwarded === null)
      );

      // Result visibility is controlled per exam by staff (showResultToStudent)
      const best = exam.showResultToStudent && !theoryPending
        ? fullyGraded.reduce<number | null>((best, a) => {
            const pct = a.totalMarks > 0 ? (a.score / a.totalMarks) * 100 : 0;
            return best === null || pct > best ? pct : best;
          }, null)
        : null;

      const eff = effectiveWindow(exam);
      let window: "upcoming" | "open" | "closed";
      if (now < eff.startsAt) window = "upcoming";
      else if (now <= eff.endsAt) window = "open";
      else window = "closed";

      const attemptsLeft = Math.max(0, exam.attemptsAllowed - exam.attempts.length);

      return {
        id: exam.id,
        title: exam.title,
        description: exam.description,
        subject: exam.subject,
        session: exam.session,
        term: exam.term,
        durationMinutes: exam.durationMinutes,
        attemptsAllowed: exam.attemptsAllowed,
        attemptsUsed: exam.attempts.length,
        attemptsLeft,
        hasInProgress: !!inProgress,
        inProgressAttemptId: inProgress?.id ?? null,
        startedAt: inProgress?.startedAt ?? null,
        remainingSeconds: inProgress ? Math.max(0, inProgress.remainingSeconds) : null,
        window,
        startsAt: eff.startsAt,
        endsAt: eff.endsAt,
        releaseMode: exam.releaseMode, // A39-1: "CLASS" | "INDIVIDUAL"
        scheduled: !!eff.sitting, // A39-1: true when this list item is the student's own sitting
        submitted: submitted.length > 0,
        bestPercentage: best,
        theoryPending,
        lastScore: exam.showResultToStudent && !theoryPending && fullyGraded.length
          ? { score: fullyGraded[0].score, totalMarks: fullyGraded[0].totalMarks }
          : null,
      };
    });

    return NextResponse.json({
      success: true,
      data: shaped,
      filterNote,
      department: scope.department,
      hiddenCount,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to load CBT list: ${message}` }, { status: 500 });
  }
}