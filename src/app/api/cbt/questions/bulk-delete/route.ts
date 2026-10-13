// src/app/api/cbt/questions/bulk-delete/route.ts
// CBT Question Bank — bulk delete (teacher/admin)
// POST { ids: string[] } → deletes every selected question that is NOT linked
// to an exam; exam-linked ones are skipped and reported back, never deleted.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole, jsonError } from "@/lib/cbt";

const MAX_IDS = 1000;

// Self-check: proves the live route file is this version (anti-stale-file).
// Open http://localhost:3000/api/cbt/questions/bulk-delete in the browser —
// you should see {"version":"BULKDEL-A23"}.
export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      version: "BULKDEL-A23",
      message: "CBT bulk-delete endpoint live. POST { ids: string[] } to delete.",
    },
    { headers: { "cache-control": "no-store" } }
  );
}

export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) return jsonError("Access denied", 403);

    const body = await request.json().catch(() => null);
    const ids: unknown = body?.ids;
    if (!Array.isArray(ids) || ids.length === 0) {
      return jsonError('Provide the question ids to delete: { ids: ["id1", "id2", ...] }');
    }
    const cleanIds = Array.from(
      new Set(ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0))
    );
    if (cleanIds.length === 0) return jsonError("No valid question ids supplied");
    if (cleanIds.length > MAX_IDS) {
      return jsonError(`Too many ids at once — delete in batches of ${MAX_IDS} or fewer`, 413);
    }

    // Load only this school's questions, and find which are exam-linked.
    const found = await db.cbtQuestion.findMany({
      where: { id: { in: cleanIds }, tenantId },
      select: {
        id: true,
        text: true,
        _count: { select: { examLinks: true } },
      },
    });
    if (found.length === 0) {
      return jsonError("None of the selected questions exist in this school's bank", 404);
    }

    const blocked = found.filter((q) => q._count.examLinks > 0);
    const deletableIds = found.filter((q) => q._count.examLinks === 0).map((q) => q.id);

    let deleted = 0;
    if (deletableIds.length > 0) {
      // tenantId in the where clause too — belt and braces.
      const result = await db.cbtQuestion.deleteMany({
        where: { id: { in: deletableIds }, tenantId },
      });
      deleted = result.count;
    }

    return NextResponse.json({
      success: true,
      data: {
        deleted,
        skipped: blocked.length,
        blocked: blocked.map((q) => ({ id: q.id, text: q.text.slice(0, 100) })),
      },
      message:
        blocked.length > 0
          ? `Deleted ${deleted} question(s), skipped ${blocked.length} (linked to exams)`
          : `Deleted ${deleted} question(s)`,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Bulk delete failed: ${message}` },
      { status: 500 }
    );
  }
}