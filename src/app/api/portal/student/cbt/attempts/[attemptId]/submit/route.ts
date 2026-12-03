// src/app/api/portal/student/cbt/attempts/[attemptId]/submit/route.ts
// Submit an attempt: server-side grading against the answer key.
// Advances the pausable clock first — if time ran out (or the exam window
// closed) the attempt is flagged autoSubmitted = true.
// A28 — papers with THEORY questions report theoryPending: objectives are
// graded instantly; the theory part waits for the teacher's manual grading.
// The result is only returned to the student when the exam's
// showResultToStudent setting is ON; scores always stay visible to staff.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireStudent, finalizeAttempt, parsePaper, theoryTotalOf, tickAttempt } from "@/lib/cbt";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ attemptId: string }> }
) {
  try {
    const { attemptId } = await params;
    const auth = await requireStudent(request);
    if (!auth.ok) {
      return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
    }
    const { student } = auth;

    const attempt = await db.cbtAttempt.findFirst({
      where: { id: attemptId, tenantId: student.tenantId, studentId: student.id },
      include: { exam: { select: { endsAt: true, showResultToStudent: true } } },
    });
    if (!attempt) return NextResponse.json({ success: false, message: "Attempt not found" }, { status: 404 });

    const showResult = attempt.exam.showResultToStudent;

    if (attempt.status === "SUBMITTED") {
      // Idempotent — return the existing result (gated by the visibility setting)
      const percentage = attempt.totalMarks > 0 ? Math.round((attempt.score / attempt.totalMarks) * 1000) / 10 : 0;
      const pending = attempt.theoryAwarded === null && theoryTotalOf(parsePaper(attempt.paper)) > 0;
      return NextResponse.json({
        success: true,
        data: {
          result: showResult
            ? { score: attempt.score, totalMarks: attempt.totalMarks, percentage, theoryPending: pending }
            : null,
          resultHidden: !showResult,
        },
      });
    }

    // Advance the pausable clock — this auto-finalizes when time is up or the window closed
    const tick = await tickAttempt(attempt, attempt.exam.endsAt);

    let result: { score: number; totalMarks: number; percentage: number; theoryPending?: boolean };
    let auto = false;

    if (tick.expired) {
      auto = true;
      result = {
        score: tick.score ?? 0,
        totalMarks: tick.totalMarks ?? 0,
        percentage: tick.percentage ?? 0,
        theoryPending: tick.theoryPending,
      };
    } else {
      const graded = await finalizeAttempt(attempt.id, student.tenantId, false);
      if (!graded.ok) return NextResponse.json({ success: false, message: graded.message }, { status: 500 });
      result = {
        score: graded.score ?? 0,
        totalMarks: graded.totalMarks ?? 0,
        percentage: graded.percentage ?? 0,
        theoryPending: graded.theoryPending,
      };
    }

    return NextResponse.json({
      success: true,
      data: {
        result: showResult ? result : null,
        resultHidden: !showResult,
        autoSubmitted: auto,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to submit attempt: ${message}` }, { status: 500 });
  }
}
