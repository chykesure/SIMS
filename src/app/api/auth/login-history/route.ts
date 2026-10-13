// src/app/api/auth/login-history/route.ts
// Recent login activity for the admin dashboard (staff-only).

import { NextResponse } from "next/server";
import { db } from "@/lib/db";

function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

function getUserId(request: Request): string {
  return request.headers.get("x-user-id") || "";
}

const STAFF_ROLES = ["ADMIN", "TEACHER", "CLASS_TEACHER", "SUBJECT_TEACHER", "STAFF", "PRINCIPAL", "BURSAR"];

export async function GET(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId || !userId) {
      return NextResponse.json({ success: false, message: "Authentication required" }, { status: 401 });
    }

    const user = await db.user.findFirst({ where: { id: userId, tenantId } });
    if (!user) {
      return NextResponse.json({ success: false, message: "User not found" }, { status: 404 });
    }
    if (!STAFF_ROLES.includes((user.role || "").toUpperCase())) {
      return NextResponse.json({ success: false, message: "Access denied" }, { status: 403 });
    }

    const entries = await db.loginHistory.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, userName: true, email: true, imageUrl: true, status: true, createdAt: true },
    });

    return NextResponse.json({ success: true, data: entries });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to fetch login history: ${message}` }, { status: 500 });
  }
}