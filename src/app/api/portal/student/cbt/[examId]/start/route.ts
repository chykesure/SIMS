// src/app/api/portal/student/cbt/[examId]/start/route.ts
// Student starts (or resumes) a CBT attempt.
// Builds the per-student paper: shuffle -> slice -> optional option shuffle.
// Pausable clock: the attempt starts with remainingSeconds = exam duration and the
// server only deducts time between confirmed pings - logging out or losing the
// network pauses the timer. Correct answers NEVER leave the server.
// A27: department scoping enforced here too - the list hides other departments'
// exams, this blocks starting one by pasting a direct link.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireStudent, buildPaper, jsonError, tickAttempt, loadDepartmentScope, subjectInScope } from "@/lib/cbt";

console.log(">>> [CBT-PROOF] portal/student/cbt/[examId]/start/route.ts - A31 loaded <<<");

export async function POST(
  request: Request,
  { params }: { params: Promise<{ examId: string }> }
) {
  try {
    const { examId } = await params;
    const auth = await requireStudent(request);
    if (!auth.ok) {
      return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
    }
    const { student } = auth;
    const now = new Date();

    const exam = await db.cbtExam.findFirst({
      where: { id: examId, tenantId: student.tenantId, status: "PUBLISHED" },
      include: {
        questions: {
          orderBy: { order: "asc" },
          include: {
            question: {
              select: { id: true, text: true, type: true, options: true, correctIndex: true, marks: true, image: true, passage: true }, // A39-4 passage
            },
          },
        },
      },
    });
    if (!exam) return jsonError("Exam not found or not published", 404);
    if (exam.class !== student.class) return jsonError("This exam is not for your class", 403);

    // A27 - department scoping: a Science student cannot start a Commerce exam
    // (and vice versa) even by pasting the direct link. General subjects and
    // unregistered subjects pass; students with no department pass always.
    const scope = await loadDepartmentScope(student.tenantId, student.department);
    if (!subjectInScope(scope, exam.subject)) {
      return jsonError("This exam is not for your department's subjects", 403);
    }

    // A39-1 - individual release: INDIVIDUAL-mode exams resolve the exam
    // window from the student's own sitting. A student without a sitting is
    // not released this exam - even by pasting the direct link.
    let effectiveStartsAt = exam.startsAt;
    let effectiveEndsAt = exam.endsAt;
    if ((exam as unknown as { releaseMode?: string }).releaseMode === "INDIVIDUAL") {
      const sitting = await db.cbtExamSitting.findFirst({
        where: { tenantId: student.tenantId, examId, studentId: student.id },
      });
      if (!sitting) {
        return jsonError("This exam has not been released for you yet. Check your exam timetable or contact your school admin.", 403);
      }
      effectiveStartsAt = sitting.startsAt;
      effectiveEndsAt = sitting.endsAt;
    }

    if (now < effectiveStartsAt) return jsonError("Your exam slot has not started yet. Check your exam timetable for your exact time.", 403);
    if (now > effectiveEndsAt) return jsonError("Your exam slot has closed", 403);

    // Resume if there is an in-progress attempt - advance the pausable clock first
    const inProgress = await db.cbtAttempt.findFirst({
      where: { tenantId: student.tenantId, examId, studentId: student.id, status: "IN_PROGRESS" },
    });

    if (inProgress) {
      // Deducts the offline gap since the last confirmed ping; if the clock ran out
      // or the exam window closed while away, the attempt is auto-submitted here.
      // A39-1 - the pausable clock is capped at the student's own slot end
      const tick = await tickAttempt(inProgress, effectiveEndsAt, now);
      if (tick.expired) {
        return NextResponse.json({
          success: true,
          data: { expired: true, attemptId: inProgress.id, message: "Time is up - this attempt was auto-submitted." },
        });
      }
      return NextResponse.json({
        success: true,
        data: {
          resumed: true,
          attemptId: inProgress.id,
          remainingSeconds: tick.remainingSeconds,
          showResultToStudent: exam.showResultToStudent,
          theoryMode: (exam as unknown as { theoryMode?: string }).theoryMode || "typed", // A31
        },
      });
    }

    // Attempts limit
    const used = await db.cbtAttempt.count({
      where: { tenantId: student.tenantId, examId, studentId: student.id },
    });
    if (used >= exam.attemptsAllowed) {
      return jsonError(`You have already used all ${exam.attemptsAllowed} attempt(s) for this exam`, 409);
    }

    // Build per-student paper
    const { paper, answerKey } = buildPaper(
      exam,
      exam.questions.map((q) => q.question)
    );
    if (paper.length === 0) return jsonError("This exam has no questions yet", 409);

    const totalMarks = paper.reduce((s, p) => s + p.marks, 0);
    // A39-1 - late start inside the slot: the clock is capped at the slot's
    // end, so starting 30 minutes before Finish leaves 30 minutes, not the
    // full exam duration.
    const remainingSeconds = Math.min(
      exam.durationMinutes * 60,
      Math.floor((effectiveEndsAt.getTime() - now.getTime()) / 1000)
    );
    if (remainingSeconds <= 0) return jsonError("Your exam slot has closed", 403);

    const attempt = await db.cbtAttempt.create({
      data: {
        tenantId: student.tenantId,
        examId,
        studentId: student.id,
        studentName: student.fullname,
        attemptNo: used + 1,
        paper: paper as unknown as import("@prisma/client").Prisma.InputJsonValue,
        answerKey: answerKey as unknown as import("@prisma/client").Prisma.InputJsonValue,
        startedAt: now,
        lastActiveAt: now,
        remainingSeconds,
        totalMarks,
      },
    });

    return NextResponse.json({
      success: true,
      data: {
        attemptId: attempt.id,
        attemptNo: attempt.attemptNo,
        remainingSeconds,
        paper, // safe: no correct answers included
        showResultToStudent: exam.showResultToStudent,
        theoryMode: (exam as unknown as { theoryMode?: string }).theoryMode || "typed", // A31
        exam: {
          id: exam.id, title: exam.title, subject: exam.subject,
          description: exam.description,
          session: exam.session, term: exam.term, class: exam.class,
          durationMinutes: exam.durationMinutes,
          shuffleQuestions: exam.shuffleQuestions,
        },
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    // A38 - the database pool saturating (Supabase EMAXCONNSESSION) used to leak
    // the raw Prisma error to students. Show a calm retry message instead; the
    // structural fix is the production DATABASE_URL transaction-pooler switch.
    if (/EMAXCONNSESSION|max clients|pool_size|Too many connections|P20\d\d/i.test(message)) {
      return NextResponse.json(
        { success: false, message: "The exam server is busy right now. Please wait a few seconds and tap Start again." },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: `Failed to start exam: ${message}` }, { status: 500 });
  }
}