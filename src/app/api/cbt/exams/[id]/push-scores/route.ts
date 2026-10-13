// src/app/api/cbt/exams/[id]/push-scores/route.ts
// Push every submitted attempt's best score for this exam into ExamScore
// (results / broadsheet). Scores are rescaled to the school's CA Assessment
// settings based on the exam's assessmentType (CA1/CA2/CA3/EXAM).

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole, jsonError, syncExamScoresToResults } from "@/lib/cbt";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) return jsonError("Access denied", 403);

    const exam = await db.cbtExam.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!exam) return jsonError("Exam not found", 404);

    const result = await syncExamScoresToResults(tenantId, id);
    if (!result.ok) return jsonError(result.message, 400);

    return NextResponse.json({
      success: true,
      message: result.message,
      data: { syncedCount: result.syncedCount ?? 0, scaledByStudent: result.scaledByStudent ?? {} },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to push scores: ${message}` }, { status: 500 });
  }
}