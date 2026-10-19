// src/lib/attendance.ts
// Shared helpers for the Attendance engine.

import { db } from "@/lib/db";

export function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

export function getUserId(request: Request): string {
  return request.headers.get("x-user-id") || "";
}

export function isStaffRole(role: string): boolean {
  const r = (role || "").toUpperCase();
  return ["ADMIN", "TEACHER", "CLASS_TEACHER", "SUBJECT_TEACHER", "STAFF", "PRINCIPAL"].includes(r);
}

/** A30-B2 — roles that may delete registers / manage the whole school */
export function isAdminRole(role: string): boolean {
  const r = (role || "").toUpperCase();
  return ["ADMIN", "PRINCIPAL", "SUPERADMIN", "BURSAR"].includes(r);
}

/**
 * A30-B2 (#5b) — the classes a teacher is allowed to mark attendance for.
 * Resolves user → Teacher profile → Teacher.classes (comma-joined titles).
 * Returns:
 *   null  → unrestricted (admin, or teacher with no classes configured — fail-open)
 *   [...] → the exact class titles this teacher may mark
 */
export async function loadTeacherClasses(tenantId: string, userId: string): Promise<string[] | null> {
  if (!tenantId || !userId) return null;
  const user = await db.user.findFirst({ where: { id: userId, tenantId }, select: { role: true, teacherId: true } });
  if (!user) return null;
  if (isAdminRole(user.role)) return null;
  if (!user.teacherId) return null; // staff account without a teacher profile — fail-open
  const teacher = await db.teacher.findFirst({ where: { id: user.teacherId, tenantId }, select: { classes: true } });
  if (!teacher) return null;
  const list = (teacher.classes || "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  return list.length > 0 ? list : null; // empty list = unrestricted (fail-open)
}

/** A30-B2 — is this class within the teacher's allowed classes? */
export function classAllowed(allowed: string[] | null, klass: string): boolean {
  if (allowed === null) return true; // unrestricted
  const k = (klass || "").toLowerCase().replace(/\s+/g, " ").trim();
  return allowed.some((c) => c.toLowerCase().replace(/\s+/g, " ").trim() === k);
}

export function jsonError(message: string, status = 400) {
  return Response.json({ success: false, message }, { status });
}

/** Students of a class (tenant-scoped), ordered by name */
export async function classRoster(tenantId: string, klass: string) {
  return db.student.findMany({
    where: { tenantId, class: klass },
    orderBy: { fullname: "asc" },
    select: { id: true, regNo: true, fullname: true, imageUrl: true },
  });
}

/** Validate + normalize a QR payload produced by the student QR cards.
 *  Format: "SIMS1:<studentId>" — versioned so future formats never clash. */
export function parseStudentQr(payload: string): { ok: true; studentId: string } | { ok: false; message: string } {
  const value = (payload || "").trim();
  if (!value) return { ok: false, message: "Empty QR payload" };
  const match = /^SIMS1:([A-Za-z0-9_-]{5,64})$/.exec(value);
  if (!match) return { ok: false, message: "Unrecognised QR code — this is not a student QR." };
  return { ok: true, studentId: match[1] };
}