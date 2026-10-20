// src/app/api/portal/student/cbt/attempts/[attemptId]/route.ts
// Resume / check an attempt.
// - IN_PROGRESS -> advance the pausable clock, return paper + saved answers + remaining time
//   (the clock only deducted time between confirmed pings, so time spent logged out is NOT lost)
// - Clock ran out / exam window closed while away -> auto-grade & return result
// - SUBMITTED   -> return result summary (hidden when the exam keeps results private)

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireStudent, parsePaper, theoryTotalOf, tickAttempt } from "@/lib/cbt";

export async function GET(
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
      include: {
        answers: true,
        exam: { select: { id: true, title: true, subject: true, durationMinutes: true, endsAt: true, showResultToStudent: true, theoryMode: true } },
      },
    });
    if (!attempt) {
      return NextResponse.json({ success: false, message: "Attempt not found" }, { status: 404 });
    }

    // Advance the pausable clock (deducts the gap since the last confirmed ping,
    // auto-submits when time is up or the exam window has closed).
    const tick = await tickAttempt(attempt, attempt.exam.endsAt);

    if (tick.expired) {
      return NextResponse.json({
        success: true,
        data: {
          state: "submitted",
          autoSubmitted: true,
          result: attempt.exam.showResultToStudent
            ? { score: tick.score, totalMarks: tick.totalMarks, percentage: tick.percentage }
            : null,
          resultHidden: !attempt.exam.showResultToStudent,
        },
      });
    }

    if (tick.status === "IN_PROGRESS") {
      const savedAnswers: Record<string, number> = {};
      const savedTextAnswers: Record<string, string> = {};
      for (const a of attempt.answers) {
        savedAnswers[a.questionId] = a.selectedIndex;
        if (a.answerText) savedTextAnswers[a.questionId] = a.answerText;
      }

      return NextResponse.json({
        success: true,
        data: {
          state: "in_progress",
          attemptId: attempt.id,
          attemptNo: attempt.attemptNo,
          remainingSeconds: tick.remainingSeconds,
          paper: parsePaper(attempt.paper), // safe: no answers included
          savedAnswers,
          savedTextAnswers,
          showResultToStudent: attempt.exam.showResultToStudent,
          theoryMode: (attempt.exam as unknown as { theoryMode?: string }).theoryMode || "typed", // A31
          exam: attempt.exam,
        },
      });
    }

    // SUBMITTED -> result summary (score withheld unless the exam shows results)
    const showResult = attempt.exam.showResultToStudent;
    const percentage = attempt.totalMarks > 0 ? Math.round((attempt.score / attempt.totalMarks) * 1000) / 10 : 0;
    const tTotal = theoryTotalOf(parsePaper(attempt.paper));
    return NextResponse.json({
      success: true,
      data: {
        state: "submitted",
        autoSubmitted: attempt.autoSubmitted,
        result: showResult
          ? {
              score: attempt.score,
              totalMarks: attempt.totalMarks,
              percentage,
              theoryPending: tTotal > 0 && attempt.theoryAwarded === null,
              theoryTotal: tTotal,
            }
          : null,
        resultHidden: !showResult,
        exam: attempt.exam,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to load attempt: ${message}` }, { status: 500 });
  }
}