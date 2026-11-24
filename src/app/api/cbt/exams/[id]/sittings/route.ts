// src/app/api/cbt/exams/[id]/sittings/route.ts
// A39-1 - Individual exam release: manage per-student sittings for one exam.
//
// GET    -> list the exam's sittings (with student name / regNo / class) + the
//           exam's releaseMode, so the admin dialog can render everything.
// POST   -> upsert ONE sitting. Two body shapes:
//             { studentId, startsAt, endsAt }     - set an exact window
//             { studentId, releaseMinutes }       - "release now for N minutes"
//           Re-sending for the same student updates their window (one sitting
//           per student per exam, @@unique([examId, studentId])).
// DELETE -> ?sittingId=... removes one sitting (student goes back to not
//           seeing the exam at all in INDIVIDUAL mode).
//
// Access: admin / principal only - the same gate as the student login repair
// (teachers and students cannot move exam windows). Exam windows are an
// exam-integrity control, not a teaching task.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, jsonError } from "@/lib/cbt";

/** Roles that must NEVER manage exam sittings (exam-integrity control) */
const BLOCKED_ROLES = ["TEACHER", "CLASS_TEACHER", "SUBJECT_TEACHER", "STAFF", "STUDENT", "PARENT"];

/** Resolve the exam id from the route params, with a query-string fallback
 *  (the A18 lesson: a stale route copy loses the context - fail loudly then). */
async function readExamId(request: Request, context?: { params: Promise<{ id: string }> }): Promise<string> {
  try {
    if (context?.params) {
      const { id } = await context.params;
      if (id) return id;
    }
  } catch {
    /* fall through to the query-string fallback */
  }
  return new URL(request.url).searchParams.get("examId") || "";
}

async function loadOwnedExam(examId: string, tenantId: string) {
  return db.cbtExam.findFirst({
    where: { id: examId, tenantId },
    select: { id: true, title: true, subject: true, class: true, releaseMode: true, startsAt: true, endsAt: true },
  });
}

async function guard(request: Request, tenantId: string) {
  const userId = getUserId(request);
  const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId }, select: { role: true } }) : null;
  if (!user || BLOCKED_ROLES.includes((user.role || "").toUpperCase())) {
    return { ok: false as const, message: "Only the school admin can manage individual exam releases." };
  }
  return { ok: true as const };
}

export async function GET(
  request: Request,
  context?: { params: Promise<{ id: string }> }
) {
  try {
    const examId = await readExamId(request, context);
    const tenantId = getTenantId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);
    if (!examId) return jsonError("Exam ID missing - fully restart the dev server (Ctrl+C, start again) and retry", 400);

    const exam = await loadOwnedExam(examId, tenantId);
    if (!exam) return jsonError("Exam not found", 404);

    const gate = await guard(request, tenantId);
    if (!gate.ok) return jsonError(gate.message, 403);

    const sittings = await db.cbtExamSitting.findMany({
      where: { tenantId, examId },
      orderBy: { startsAt: "asc" },
    });

    // studentId is a plain string (no relation) - load the names in one query
    const studentIds = [...new Set(sittings.map((s) => s.studentId))];
    const students = studentIds.length
      ? await db.student.findMany({
          where: { tenantId, id: { in: studentIds } },
          select: { id: true, fullname: true, regNo: true, class: true },
        })
      : [];
    const studentById = new Map(students.map((s) => [s.id, s]));

    const now = new Date();
    const shaped = sittings.map((s) => {
      const student = studentById.get(s.studentId);
      const window: "upcoming" | "open" | "closed" =
        now < s.startsAt ? "upcoming" : now <= s.endsAt ? "open" : "closed";
      return {
        id: s.id,
        studentId: s.studentId,
        studentName: student?.fullname || "(student removed)",
        regNo: student?.regNo || "",
        studentClass: student?.class || "",
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        window,
      };
    });

    return NextResponse.json({ success: true, data: { exam, sittings: shaped } });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to load sittings: ${message}` }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  context?: { params: Promise<{ id: string }> }
) {
  try {
    const examId = await readExamId(request, context);
    const tenantId = getTenantId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);
    if (!examId) return jsonError("Exam ID missing - fully restart the dev server (Ctrl+C, start again) and retry", 400);

    const exam = await loadOwnedExam(examId, tenantId);
    if (!exam) return jsonError("Exam not found", 404);

    const gate = await guard(request, tenantId);
    if (!gate.ok) return jsonError(gate.message, 403);

    const body = await request.json();
    const studentId = String(body.studentId || "");
    if (!studentId) return jsonError("Pick a student for this sitting");

    const student = await db.student.findFirst({
      where: { id: studentId, tenantId },
      select: { id: true, fullname: true, class: true },
    });
    if (!student) return jsonError("That student is not in this school");

    let startsAt: Date;
    let endsAt: Date;

    if (body.releaseMinutes !== undefined) {
      // "Release now for N minutes" - also the re-open tool for a student
      // who missed their original slot.
      const minutes = Number(body.releaseMinutes);
      if (!Number.isFinite(minutes) || minutes < 5 || minutes > 600) {
        return jsonError("Release minutes must be between 5 and 600");
      }
      startsAt = new Date();
      endsAt = new Date(Date.now() + minutes * 60 * 1000);
    } else {
      const start = body.startsAt ? new Date(body.startsAt) : null;
      const end = body.endsAt ? new Date(body.endsAt) : null;
      if (!start || isNaN(start.getTime())) return jsonError("A valid start date/time is required");
      if (!end || isNaN(end.getTime())) return jsonError("A valid end date/time is required");
      if (end <= start) return jsonError("The sitting end must be after its start");
      startsAt = start;
      endsAt = end;
    }

    const sitting = await db.cbtExamSitting.upsert({
      where: { examId_studentId: { examId, studentId } },
      create: { tenantId, examId, studentId, startsAt, endsAt },
      update: { startsAt, endsAt },
    });

    return NextResponse.json({
      success: true,
      data: sitting,
      message: `Sitting saved for ${student.fullname}`,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to save sitting: ${message}` }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  context?: { params: Promise<{ id: string }> }
) {
  try {
    const examId = await readExamId(request, context);
    const tenantId = getTenantId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);
    if (!examId) return jsonError("Exam ID missing - fully restart the dev server (Ctrl+C, start again) and retry", 400);

    const exam = await loadOwnedExam(examId, tenantId);
    if (!exam) return jsonError("Exam not found", 404);

    const gate = await guard(request, tenantId);
    if (!gate.ok) return jsonError(gate.message, 403);

    const sittingId = new URL(request.url).searchParams.get("sittingId") || "";
    if (!sittingId) return jsonError("sittingId is required");

    const existing = await db.cbtExamSitting.findFirst({ where: { id: sittingId, tenantId, examId } });
    if (!existing) return jsonError("Sitting not found", 404);

    await db.cbtExamSitting.delete({ where: { id: sittingId } });
    return NextResponse.json({ success: true, message: "Sitting removed" });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to remove sitting: ${message}` }, { status: 500 });
  }
}