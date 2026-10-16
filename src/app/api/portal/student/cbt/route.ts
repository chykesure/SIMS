// src/app/api/portal/student/cbt/route.ts
// Student portal — CBT overview: available / upcoming / completed exams for the student's class
// A27: department-based subject scoping — a senior student (Science / Art /
// Commerce) only sees exams for subjects tagged with their department, plus
// general subjects (subjects with no department tag, e.g. English, Maths).
// Students with no department (None) see everything for their class, unchanged.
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

    // Published exams for the student's class, current window or future, plus recently-ended ones
    const exams = await db.cbtExam.findMany({
      where: {
        tenantId: student.tenantId,
        status: "PUBLISHED",
        class: student.class,
        endsAt: { gte: new Date(now.getTime() - 1000 * 60 * 60 * 24 * 30) }, // keep 30 days of history
      },
      orderBy: { startsAt: "asc" },
      include: {
        attempts: { where: { studentId: student.id }, orderBy: { attemptNo: "desc" } },
      },
    });

    // A27 — keep only exams whose subject is inside the student's department scope
    const visible = exams.filter((e) => subjectInScope(scope, e.subject));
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

      let window: "upcoming" | "open" | "closed";
      if (now < exam.startsAt) window = "upcoming";
      else if (now <= exam.endsAt) window = "open";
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
        startsAt: exam.startsAt,
        endsAt: exam.endsAt,
        submitted: submitted.length > 0,
        bestPercentage: best,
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