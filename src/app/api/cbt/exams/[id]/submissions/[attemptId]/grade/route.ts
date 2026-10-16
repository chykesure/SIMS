// src/app/api/cbt/exams/[id]/submissions/[attemptId]/grade/route.ts
// A28 — teacher manually grades the THEORY part of a submitted attempt.
// Body: { grades: [{ questionId, marks }, ...] } — every theory question in the
// paper must be included. Awards are stored per answer, the attempt's
// theoryAwarded is set, and score/totalMarks expand to the FULL paper.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  getTenantId, getUserId, isStaffRole, jsonError,
  gradeAnswers, parseAnswerKey, parsePaper,
} from "@/lib/cbt";

export async function POST(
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

    const attempt = await db.cbtAttempt.findFirst({
      where: { id: attemptId, tenantId, examId: id },
      include: { answers: true },
    });
    if (!attempt) return jsonError("Attempt not found", 404);
    if (attempt.status !== "SUBMITTED") {
      return jsonError("This attempt has not been submitted yet — wait for the student to finish", 409);
    }

    const body = await request.json();
    const grades = Array.isArray(body?.grades) ? body.grades : [];
    if (grades.length === 0) return jsonError("No grades supplied");

    const paper = parsePaper(attempt.paper);
    const theoryItems = paper.filter((p) => (p.type || "").toUpperCase() === "THEORY");
    if (theoryItems.length === 0) return jsonError("This paper has no theory questions to grade");

    const byId = new Map(theoryItems.map((p) => [p.id, p]));
    const seen = new Set<string>();
    let theoryAwarded = 0;
    const cleanGrades: { questionId: string; marks: number }[] = [];
    for (const g of grades) {
      const item = byId.get(String(g?.questionId || ""));
      if (!item) return jsonError(`Question ${g?.questionId} is not a theory question in this paper`);
      if (seen.has(item.id)) return jsonError("Duplicate grade for the same question");
      seen.add(item.id);
      const marks = Number(g?.marks);
      if (!Number.isFinite(marks) || marks < 0 || marks > item.marks) {
        return jsonError(`Marks for a theory question must be between 0 and ${item.marks}`);
      }
      const rounded = Math.round(marks * 10) / 10;
      theoryAwarded += rounded;
      cleanGrades.push({ questionId: item.id, marks: rounded });
    }
    if (seen.size !== theoryItems.length) {
      return jsonError(`Grade ALL theory questions — ${theoryItems.length - seen.size} still missing`);
    }

    // Recompute: objectives part from the auto-grader, theory part from the teacher
    const grade = gradeAnswers(paper, parseAnswerKey(attempt.answerKey), attempt.answers);
    const newScore = grade.score + theoryAwarded;
    const newTotal = grade.objTotal + grade.theoryTotal;

    const now = new Date();
    await db.$transaction([
      ...cleanGrades.map((g) =>
        db.cbtAnswer.upsert({
          where: { attemptId_questionId: { attemptId, questionId: g.questionId } },
          create: {
            tenantId, attemptId, questionId: g.questionId,
            selectedIndex: -1, answerText: "",
            isCorrect: g.marks > 0, marksAwarded: g.marks, answeredAt: now,
          },
          update: { isCorrect: g.marks > 0, marksAwarded: g.marks },
        })
      ),
      db.cbtAttempt.update({
        where: { id: attemptId },
        data: {
          theoryAwarded,
          score: newScore,
          totalMarks: newTotal,
        },
      }),
    ]);

    return NextResponse.json({
      success: true,
      message: `Theory graded — ${theoryAwarded}/${grade.theoryTotal} theory marks awarded. Total: ${newScore}/${newTotal}`,
      data: {
        attemptId,
        theoryAwarded,
        theoryTotal: grade.theoryTotal,
        score: newScore,
        totalMarks: newTotal,
        percentage: newTotal > 0 ? Math.round((newScore / newTotal) * 1000) / 10 : 0,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to save grades: ${message}` }, { status: 500 });
  }
}