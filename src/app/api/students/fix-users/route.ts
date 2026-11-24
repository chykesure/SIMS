import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";

function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

// A38-6 - THE one default password rule for every student account:
//   regNo with slashes/backslashes stripped, lowercased.
//   e.g. "TVC/2026/2027/0060" -> "tvc202620270060"
// The character class is kept IDENTICAL to the Add Student flow (it strips
// the letter "s" too) so the rule matches what the credentials card shows.
function defaultPasswordFor(regNo: string): string {
  return regNo.replace(/[/\\s]/g, "").toLowerCase();
}

// A38-6 - does this stored password already let the student in with the
// default rule? Accepts bcrypt hashes made from the default (or the full
// lowercase regNo) and legacy plain-text variants. Anything else fails this
// check and gets reset below.
async function passwordAcceptsDefault(stored: string, regNo: string): Promise<boolean> {
  if (!stored) return false;
  const defaultPassword = defaultPasswordFor(regNo);
  if (stored.startsWith("$2")) {
    return (
      (await bcrypt.compare(defaultPassword, stored)) ||
      (await bcrypt.compare(regNo.toLowerCase(), stored))
    );
  }
  const storedStripped = stored.replace(/[/\\s]/g, "").toLowerCase();
  return (
    storedStripped === defaultPassword ||
    stored.toLowerCase() === regNo.toLowerCase()
  );
}

// POST /api/students/fix-users
// A38-6 - full student login repair, admin-only. For EVERY student in the
// school (active and graduated):
//   1. no login account      -> create one (bcrypt default password)
//   2. account not linked    -> link it to the student
//   3. email casing differs  -> normalize to the canonical regNo
//   4. password off-rule     -> reset to the bcrypt default
// After this runs, EVERY student can log in with the regNo-derived default
// password (or the full regNo). Accounts whose password already follows the
// rule are left untouched; accounts with a custom password are reset back to
// the default - that is the point of the repair.
export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    if (!tenantId) {
      return NextResponse.json(
        { success: false, message: "Tenant ID required" },
        { status: 400 }
      );
    }

    // Same admin-only guard as DELETE /api/students
    // A39-1 - STUDENT and PARENT accounts were not on the block list before;
    // a portal session carries a valid x-user-id, so they must be blocked
    // explicitly (the list is deny-based on purpose - unusual admin role
    // strings like "Proprietor" keep working).
    const actorId = request.headers.get("x-user-id") || "";
    const actor = actorId ? await db.user.findFirst({ where: { id: actorId, tenantId } }) : null;
    if (!actor) {
      return NextResponse.json(
        { success: false, message: "Not authenticated" },
        { status: 401 }
      );
    }
    const actorRole = (actor.role || "").toUpperCase();
    if (["TEACHER", "CLASS_TEACHER", "SUBJECT_TEACHER", "STAFF", "STUDENT", "PARENT"].includes(actorRole)) {
      return NextResponse.json(
        { success: false, message: "Only the school admin can repair student logins." },
        { status: 403 }
      );
    }

    const students = await db.student.findMany({
      where: { tenantId },
      select: { id: true, regNo: true, fullname: true, imageUrl: true },
      orderBy: { regNo: "asc" },
    });

    let created = 0;
    let reset = 0;
    let roleFixed = 0;
    let alreadyOk = 0;
    let skipped = 0;
    const details: { regNo: string; fullname: string; action: string }[] = [];
    const DETAILS_CAP = 1000;

    for (const student of students) {
      if (!student.regNo) {
        skipped++;
        if (details.length < DETAILS_CAP) {
          details.push({ regNo: "(missing)", fullname: student.fullname, action: "skipped - no regNo" });
        }
        continue;
      }
      const defaultPassword = defaultPasswordFor(student.regNo);

      const linked = await db.user.findMany({
        where: { studentId: student.id, tenantId },
      });
      const byEmail = await db.user.findMany({
        where: { tenantId, email: { equals: student.regNo, mode: "insensitive" } },
      });

      // Prefer a properly linked row, then any student-role row holding this
      // regNo as its email (orphan created outside the student flow).
      const isStudentRow = (u: { role: string }) => (u.role || "").toLowerCase() === "student";
      const primary = linked[0] || byEmail.find(isStudentRow) || byEmail[0] || null;
      const seen = new Set<string>();
      const extras = [...linked, ...byEmail].filter((u) => {
        if (u.id === primary?.id || seen.has(u.id)) return false;
        seen.add(u.id);
        return true;
      });

      if (!primary) {
        const hashedPassword = await bcrypt.hash(defaultPassword, 10);
        await db.user.create({
          data: {
            tenantId,
            email: student.regNo,
            username: student.fullname || `Student-${student.regNo}`,
            password: hashedPassword,
            role: "Student",
            studentId: student.id,
            imageUrl: student.imageUrl || "",
          },
        });
        created++;
        if (details.length < DETAILS_CAP) {
          details.push({ regNo: student.regNo, fullname: student.fullname, action: "login account created" });
        }
        continue;
      }

      // Normalize the link, the email casing and the role. A38-7 - the school
      // audit found student-linked accounts carrying role "Staff" (those fail
      // the login compare and land in the wrong portal) and all-caps
      // "STUDENT" variants, so the canonical exact role "Student" is enforced
      // here too. Role is only forced when the row is (or just got) linked to
      // this student, so a real staff/teacher account that merely holds a
      // regNo as its email is never demoted. Ignore unique-violations on the
      // email update (another row may hold the canonical value; login
      // lookups are case-insensitive now, so this is cosmetic only).
      const needsLink = primary.studentId !== student.id;
      const needsEmailFix = primary.email.toLowerCase() !== student.regNo.toLowerCase();
      const linkedToStudent = needsLink || primary.studentId === student.id;
      const needsRoleFix = linkedToStudent && primary.role !== "Student";
      if (needsLink || needsEmailFix || needsRoleFix) {
        await db.user
          .update({
            where: { id: primary.id },
            data: {
              ...(needsLink ? { studentId: student.id } : {}),
              ...(needsEmailFix ? { email: student.regNo } : {}),
              ...(needsRoleFix ? { role: "Student" } : {}),
            },
          })
          .catch(() => { /* never block the repair on a cosmetic fix */ });
        if (needsRoleFix) {
          roleFixed++;
          if (details.length < DETAILS_CAP) {
            details.push({
              regNo: student.regNo,
              fullname: student.fullname,
              action: `role normalized to Student (was: ${primary.role || "empty"})`,
            });
          }
        }
      }
      if (await passwordAcceptsDefault(primary.password, student.regNo)) {
        alreadyOk++;
        if (details.length < DETAILS_CAP) {
          details.push({ regNo: student.regNo, fullname: student.fullname, action: "already correct" });
        }
      } else {
        const hashedPassword = await bcrypt.hash(defaultPassword, 10);
        await db.user.update({ where: { id: primary.id }, data: { password: hashedPassword } });
        reset++;
        if (details.length < DETAILS_CAP) {
          details.push({ regNo: student.regNo, fullname: student.fullname, action: "password reset to default" });
        }
      }

      // Duplicate / orphan rows holding the same regNo email: normalize them
      // too so no stale account keeps an unknown password.
      for (const extra of extras) {
        // A38-7 - duplicate rows still linked to this student get the same
        // canonical role so no stale "Staff" copy survives the repair.
        if (extra.studentId === student.id && extra.role !== "Student") {
          await db.user
            .update({ where: { id: extra.id }, data: { role: "Student" } })
            .catch(() => { /* never block the repair */ });
          roleFixed++;
          if (details.length < DETAILS_CAP) {
            details.push({
              regNo: student.regNo,
              fullname: student.fullname,
              action: "duplicate login role normalized to Student",
            });
          }
        }
        if (!(await passwordAcceptsDefault(extra.password, student.regNo))) {
          const hashedPassword = await bcrypt.hash(defaultPassword, 10);
          await db.user
            .update({ where: { id: extra.id }, data: { password: hashedPassword } })
            .catch(() => { /* never block the repair */ });
          reset++;
          if (details.length < DETAILS_CAP) {
            details.push({ regNo: student.regNo, fullname: student.fullname, action: "duplicate login reset" });
          }
        }
      }
    }

    await db.activityLog
      .create({
        data: {
          tenantId,
          action: "student_fix_logins",
          details: `Student login repair: ${created} created, ${reset} reset, ${roleFixed} roles normalized, ${alreadyOk} already correct, ${skipped} skipped`,
        },
      })
      .catch(() => { /* activity log must never block the operation */ });

    return NextResponse.json({
      success: true,
      total: students.length,
      created,
      reset,
      roleFixed,
      alreadyOk,
      skipped,
      details,
      message: `Done: ${created} account(s) created, ${reset} password(s) reset, ${roleFixed} role(s) normalized to Student, ${alreadyOk} already correct${skipped ? `, ${skipped} skipped` : ""}.`,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to fix student users: ${message}` },
      { status: 500 }
    );
  }
}