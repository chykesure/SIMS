// src/app/api/portal/student/cbt/attempts/[attemptId]/answer/route.ts
// Auto-save a single answer while the attempt is in progress.
// Every save also advances the pausable exam clock (acts as an activity ping).
// Validates the question belongs to the served paper and the index to its options.
// A28 - THEORY questions save typed text (answerText) instead of an option index.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireStudent, parsePaper, tickAttempt } from "@/lib/cbt";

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
      include: { exam: true }, // A31: full exam row so the theory-mode guard can read theoryMode
    });
    if (!attempt) return NextResponse.json({ success: false, message: "Attempt not found" }, { status: 404 });

    const now = new Date();
    if (attempt.status !== "IN_PROGRESS") {
      return NextResponse.json({ success: false, message: "This attempt has already been submitted" }, { status: 409 });
    }

    // Advance the pausable clock - if time is up, answers can no longer be saved
    const tick = await tickAttempt(attempt, attempt.exam.endsAt, now);
    if (tick.expired) {
      return NextResponse.json({ success: false, message: "Time is up - answers can no longer be saved" }, { status: 410 });
    }

    const body = await request.json();
    const { questionId, selectedIndex, answerText } = body;
    if (!questionId) return NextResponse.json({ success: false, message: "questionId is required" }, { status: 400 });

    const paper = parsePaper(attempt.paper);
    const item = paper.find((p) => p.id === questionId);
    if (!item) return NextResponse.json({ success: false, message: "Question is not part of this attempt" }, { status: 400 });

    const isTheory = (item.type || "").toUpperCase() === "THEORY";

    // A31 - Theory Paper Mode: on-paper exams reject typed theory answers.
    // Section B is read on screen and written on the physical answer sheet.
    const examTheoryMode = (attempt.exam as unknown as { theoryMode?: string }).theoryMode || "typed";
    if (isTheory && examTheoryMode === "on_paper") {
      return NextResponse.json(
        { success: false, message: "This exam's theory section is answered on paper - read Section B and write your answers on the answer sheet given to you." },
        { status: 400 }
      );
    }

    if (isTheory) {
      // A28 - theory answer: typed text, kept verbatim for the teacher to grade
      const text = typeof answerText === "string" ? answerText.slice(0, 5000) : "";
      await db.cbtAnswer.upsert({
        where: { attemptId_questionId: { attemptId, questionId } },
        create: { tenantId: student.tenantId, attemptId, questionId, selectedIndex: -1, answerText: text, answeredAt: now },
        update: { answerText: text, answeredAt: now },
      });
      return NextResponse.json({ success: true, data: { saved: true, remainingSeconds: tick.remainingSeconds } });
    }

    const idx = Number(selectedIndex);
    if (!Number.isInteger(idx) || idx < -1 || idx >= item.options.length) {
      return NextResponse.json({ success: false, message: "Invalid option index" }, { status: 400 });
    }

    await db.cbtAnswer.upsert({
      where: { attemptId_questionId: { attemptId, questionId } },
      create: { tenantId: student.tenantId, attemptId, questionId, selectedIndex: idx, answeredAt: now },
      update: { selectedIndex: idx, answeredAt: now },
    });

    return NextResponse.json({ success: true, data: { saved: true, remainingSeconds: tick.remainingSeconds } });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to save answer: ${message}` }, { status: 500 });
  }
}