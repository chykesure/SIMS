// src/app/api/cbt/exams/[id]/submissions/[attemptId]/route.ts
// A28 -- staff view of ONE attempt for manual theory grading.
// Merges the served paper, the server-only answer key (marking guides) and the
// student's saved answers into a single grading-ready list.
// THEORY items expose the model answer + the student's typed answer.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole, jsonError, parseAnswerKey, parsePaper } from "@/lib/cbt";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; attemptId: string }> }
) {
  try {
    const { id, attemptId } = await params;
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId }, select: { role: true } }) : null;
    if (!user || !isStaffRole(user.role)) return jsonError("Access denied", 403);

    const exam = await db.cbtExam.findFirst({
      where: { id, tenantId },
      select: { id: true, title: true, subject: true, class: true },
    });
    if (!exam) return jsonError("Exam not found", 404);

    const attempt = await db.cbtAttempt.findFirst({
      where: { id: attemptId, tenantId, examId: id },
      include: { answers: true },
    });
    if (!attempt) return jsonError("Attempt not found", 404);

    const paper = parsePaper(attempt.paper);
    const key = parseAnswerKey(attempt.answerKey);
    const byQuestion = new Map(attempt.answers.map((a) => [a.questionId, a]));

    const items = paper.map((p, i) => {
      const a = byQuestion.get(p.id);
      const isTheory = (p.type || "").toUpperCase() === "THEORY";
      return {
        questionId: p.id,
        no: i + 1,
        type: p.type,
        text: p.text,
        image: p.image || "",
        passage: p.passage || "", // A39-4
        marks: p.marks,
        theory: isTheory,
        // student's response
        selectedIndex: a ? a.selectedIndex : -1,
        selectedOption: !isTheory && a && a.selectedIndex >= 0 ? (p.options[a.selectedIndex] ?? "") : "",
        answerText: a ? a.answerText : "",
        // grading state
        marksAwarded: a ? a.marksAwarded : 0,
        graded: isTheory ? (attempt.theoryAwarded !== null && !!a) : a ? a.marksAwarded > 0 : false,
        // teacher-only marking guide (THEORY)
        modelAnswer: isTheory ? (key[p.id]?.modelAnswer || "") : undefined,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        exam: { id: exam.id, title: exam.title, subject: exam.subject, class: exam.class },
        attempt: {
          id: attempt.id,
          studentName: attempt.studentName,
          attemptNo: attempt.attemptNo,
          status: attempt.status,
          score: attempt.score,
          totalMarks: attempt.totalMarks,
          theoryAwarded: attempt.theoryAwarded,
          submittedAt: attempt.submittedAt,
          autoSubmitted: attempt.autoSubmitted,
        },
        items,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to load attempt: ${message}` }, { status: 500 });
  }
}