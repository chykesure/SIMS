import { NextResponse } from "next/server";
import { db } from "@/lib/db";

function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

// A38-3 - valid enrollment statuses (mirrors the Student.status schema comment)
const VALID_STATUSES = ["active", "graduated", "transferred", "withdrawn"];

// PUT /api/students/bulk-status
// Body: { ids: string[], status: "active" | "graduated" | "transferred" | "withdrawn" }
// Bulk enrollment-status change, e.g. graduate a whole class at end of session.
// Admin-only (same role rules as student DELETE). Graduating never deletes
// anything: results, scores and logins stay exactly where they are.
export async function PUT(request: Request) {
  try {
    const tenantId = getTenantId(request);
    if (!tenantId) {
      return NextResponse.json(
        { success: false, message: "Tenant ID required" },
        { status: 400 }
      );
    }

    const body = await request.json();
    const { ids, status } = body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { success: false, message: "ids array is required" },
        { status: 400 }
      );
    }
    if (!VALID_STATUSES.includes(status)) {
      return NextResponse.json(
        { success: false, message: `status must be one of: ${VALID_STATUSES.join(", ")}` },
        { status: 400 }
      );
    }

    // Same admin-only guard as DELETE /api/students
    const actorId = request.headers.get("x-user-id") || "";
    const actor = actorId ? await db.user.findFirst({ where: { id: actorId, tenantId } }) : null;
    if (!actor) {
      return NextResponse.json(
        { success: false, message: "Not authenticated" },
        { status: 401 }
      );
    }
    const actorRole = (actor.role || "").toUpperCase();
    if (["TEACHER", "CLASS_TEACHER", "SUBJECT_TEACHER", "STAFF"].includes(actorRole)) {
      return NextResponse.json(
        { success: false, message: "Only the school admin can change enrollment status." },
        { status: 403 }
      );
    }

    const result = await db.student.updateMany({
      where: { tenantId, id: { in: ids } },
      data: { status },
    });

    await db.activityLog
      .create({
        data: {
          tenantId,
          action: "student_bulk_status",
          details: `Bulk status change: ${result.count} student(s) set to "${status}"`,
        },
      })
      .catch(() => { /* activity log must never block the operation */ });

    return NextResponse.json({
      success: true,
      updated: result.count,
      message: `${result.count} student(s) marked as ${status}`,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to update students: ${message}` },
      { status: 500 }
    );
  }
}