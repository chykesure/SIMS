import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";

function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

// ── Auto-generate RegNo ──
// Format: ABBR/SESSION/0001 (e.g. TKA/2025-2026/0001)
async function generateRegNo(tenantId: string): Promise<string> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
  const schoolName = tenant?.name || "SCH";
  const skipWords = ["of", "the", "and", "for", "in", "on", "at", "to", "a", "an"];
  const abbr = schoolName
    .split(/\s+/)
    .filter((w) => !skipWords.includes(w.toLowerCase()))
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 3) || "SCH";

  // Get active session from Session table
  const activeSession = await db.session.findFirst({
    where: { tenantId, active: "Yes" },
  });

  // Fallback to Resumption table, then current year
  const session = activeSession
    ? `${activeSession.sessionOne}/${activeSession.sessionTwo}`
    : await db.resumption.findFirst({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
    }).then((r) => r?.session || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`);

  // A38-4 - sequence per session exactly like the reg-number preview route
  // (/api/students/generate-reg) and the CSV import do: take the LAST existing
  // number for this school+session and add 1. The old rule (total student
  // count + 1) made saved regNos jump or differ from the number pre-filled in
  // the Add Student form whenever students were deleted or imported.
  const slashPrefix = `${abbr}/${session}/`;
  const dashPrefix = `${abbr}-${session}-`;
  const lastStudent = await db.student.findFirst({
    where: {
      tenantId,
      OR: [
        { regNo: { startsWith: slashPrefix } },
        { regNo: { startsWith: dashPrefix } },
      ],
    },
    orderBy: { regNo: "desc" },
  });

  let nextNum = 1;
  if (lastStudent?.regNo) {
    // Extract the last number from either format
    const parts = lastStudent.regNo.split(/[\/-]/);
    const lastNum = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(lastNum)) {
      nextNum = lastNum + 1;
    }
  }
  const padded = String(nextNum).padStart(4, "0");

  const regNo = `${slashPrefix}${padded}`;

  const existing = await db.student.findFirst({
    where: { tenantId, regNo },
  });
  if (existing) {
    let attempt = nextNum + 1;
    while (attempt < nextNum + 100) {
      const candidate = `${abbr}/${session}/${String(attempt).padStart(4, "0")}`;
      const taken = await db.student.findFirst({
        where: { tenantId, regNo: candidate },
      });
      if (!taken) return candidate;
      attempt++;
    }
    return `${abbr}/${session}/${padded}-${Date.now().toString(36)}`;
  }

  return regNo;
}

export async function GET(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const { searchParams } = new URL(request.url);
    const classFilter = searchParams.get("class");
    const q = searchParams.get("q")?.trim() || "";
    // A38-3 - status param: "active" filters to enrolled students, "all" (or
    // omitted) returns everyone including graduates so historical data (past
    // results, broadsheets, fee history) stays visible. Default = ALL on
    // purpose: forgetting the param must never hide a graduate's history.
    const statusFilter = searchParams.get("status")?.trim() || "";

    const where: Record<string, unknown> = { tenantId };
    if (classFilter) {
      where.class = { equals: classFilter };
    }
    if (q) {
      where.OR = [
        { fullname: { contains: q } },
        { regNo: { contains: q } },
        { gender: { contains: q } },
        { class: { contains: q } },
      ];
    }

    if (statusFilter && statusFilter !== "all") {
      where.status = statusFilter;
    }

    const students = await db.student.findMany({
      where,
      orderBy: { fullname: "asc" },
    });

    return NextResponse.json(students);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to fetch students: ${message}` },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const body = await request.json();
    const { fullname, gender, dateOfBirth, class: studentClass, classRef, basic, department, parentNo, stateOfOrigin, lga, homeAddress, imageUrl } = body;

    if (!fullname || !studentClass) {
      return NextResponse.json(
        { success: false, message: "Fullname and class are required" },
        { status: 400 }
      );
    }

    // ─── Check for active session ───
    const activeSession = await db.session.findFirst({
      where: { tenantId, active: "Yes" },
    });

    if (!activeSession) {
      return NextResponse.json(
        {
          success: false,
          message: "No active academic session found. Please set an active session before adding students.",
          code: "NO_ACTIVE_SESSION",
        },
        { status: 400 }
      );
    }

    // ─── Check for duplicate student (same fullname + class in same tenant) ───
    const duplicate = await db.student.findFirst({
      where: { tenantId, fullname, class: studentClass },
    });
    if (duplicate) {
      return NextResponse.json(
        {
          success: false,
          message: `A student named "${fullname}" already exists in class "${studentClass}". Duplicate entries are not allowed.`,
          code: "DUPLICATE_STUDENT",
        },
        { status: 409 }
      );
    }

    const regNo = await generateRegNo(tenantId);

    const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
    if (tenant) {
      // A38-3 - graduated/transferred/withdrawn students no longer occupy
      // plan slots, so the limit check counts ACTIVE students only.
      const studentCount = await db.student.count({ where: { tenantId, status: "active" } });
      if (studentCount >= tenant.maxStudents) {
        return NextResponse.json(
          {
            success: false,
            message: `Student limit reached (${tenant.maxStudents}). Upgrade your plan to add more students.`,
            code: "PLAN_LIMIT",
          },
          { status: 403 }
        );
      }
    }

    const student = await db.student.create({
      data: {
        tenantId,
        regNo,
        fullname,
        gender: gender || "",
        dateOfBirth: dateOfBirth || "",
        class: studentClass,
        classRef: classRef || "",
        basic: basic || "",
        department: department || "",
        parentNo: parentNo || "",
        stateOfOrigin: stateOfOrigin || "",
        lga: lga || "",
        homeAddress: homeAddress || "",
        imageUrl: imageUrl || "",
      },
    });

    const defaultPassword = regNo.replace(/[/\\s]/g, "").toLowerCase();
    const hashedPassword = await bcrypt.hash(defaultPassword, 10);
    const existingUser = await db.user.findFirst({
      where: { tenantId, email: regNo },
    });

    if (!existingUser) {
      await db.user.create({
        data: {
          tenantId,
          email: regNo,
          username: fullname,
          password: hashedPassword,
          role: "Student",
          studentId: student.id,
          imageUrl: imageUrl || "",
        },
      });
    }

    return NextResponse.json(
      {
        ...student,
        credentials: {
          loginId: regNo,
          defaultPassword,
        },
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to create student: ${message}` },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const body = await request.json();
    const { id, ...data } = body;

    if (!id) {
      return NextResponse.json(
        { success: false, message: "Student id is required" },
        { status: 400 }
      );
    }

    const existing = await db.student.findFirst({ where: { id, tenantId } });
    if (!existing) {
      return NextResponse.json(
        { success: false, message: "Student not found" },
        { status: 404 }
      );
    }

    // If fullname or class is being changed, check for duplicates (excluding current student)
    if (data.fullname || data.class) {
      const newFullname = data.fullname || existing.fullname;
      const newClass = data.class || existing.class;
      const duplicate = await db.student.findFirst({
        where: {
          tenantId,
          fullname: newFullname,
          class: newClass,
          id: { not: id },
        },
      });
      if (duplicate) {
        return NextResponse.json(
          {
            success: false,
            message: `A student named "${newFullname}" already exists in class "${newClass}". Duplicate entries are not allowed.`,
            code: "DUPLICATE_STUDENT",
          },
          { status: 409 }
        );
      }
    }

    // ─── A42-B: NAME CHANGE CASCADE ───
    // Scores, stored results, positions and remarks are linked to the student
    // by NAME TEXT (ExamScore / StudentRecord / ClassPosition / remark tables
    // carry no studentId), so renaming only the Student row used to orphan
    // every score already entered under the old name and the report card
    // would come out blank. When the name is changing, sweep every table
    // that still carries the old name BEFORE updating the Student row:
    // if anything below ever failed, a retry finds nothing left to sweep
    // and simply completes the rename.
    const newFullname = typeof data.fullname === "string" ? data.fullname : "";
    if (newFullname && newFullname !== existing.fullname) {
      const norm = (s: string) => (s || "").toLowerCase().replace(/\s+/g, " ").trim();
      const oldFullname = existing.fullname;
      const oldKey = norm(oldFullname);

      // If ANOTHER student still bears the old name, restrict the sweep to
      // this student's class so the other student's rows are untouched.
      const twins = await db.student.findMany({
        where: {
          tenantId,
          id: { not: id },
          fullname: { equals: oldFullname, mode: "insensitive" },
        },
        select: { fullname: true },
      });
      const twinExists = twins.some((t) => norm(t.fullname) === oldKey);
      const scope = twinExists ? { class: existing.class } : {};

      // 1) Score rows — the report card subject list is linked by name only.
      const scoreRows = await db.examScore.findMany({
        where: { tenantId, fullname: { equals: oldFullname, mode: "insensitive" }, ...scope },
        select: { id: true, fullname: true },
      });
      const scoreIds = scoreRows.filter((r) => norm(r.fullname) === oldKey).map((r) => r.id);
      if (scoreIds.length) {
        await db.examScore.updateMany({ where: { id: { in: scoreIds } }, data: { fullname: newFullname } });
      }

      // 2) Stored term results — average / passed / failed on the report
      //    card and performance table.
      const recRows = await db.studentRecord.findMany({
        where: { tenantId, fullname: { equals: oldFullname, mode: "insensitive" }, ...scope },
        select: { id: true, fullname: true },
      });
      const recIds = recRows.filter((r) => norm(r.fullname) === oldKey).map((r) => r.id);
      if (recIds.length) {
        await db.studentRecord.updateMany({ where: { id: { in: recIds } }, data: { fullname: newFullname } });
      }

      // 3) Class positions — broadsheet and the report card position line.
      const posRows = await db.classPosition.findMany({
        where: { tenantId, fullname: { equals: oldFullname, mode: "insensitive" }, ...scope },
        select: { id: true, fullname: true },
      });
      const posIds = posRows.filter((r) => norm(r.fullname) === oldKey).map((r) => r.id);
      if (posIds.length) {
        await db.classPosition.updateMany({ where: { id: { in: posIds } }, data: { fullname: newFullname } });
      }

      // 4) Report card remarks (teacher + principal).
      const tRemarkRows = await db.teacherRemark.findMany({
        where: { tenantId, studentName: { equals: oldFullname, mode: "insensitive" } },
        select: { id: true, studentName: true },
      });
      const tRemarkIds = tRemarkRows.filter((r) => norm(r.studentName || "") === oldKey).map((r) => r.id);
      if (tRemarkIds.length) {
        await db.teacherRemark.updateMany({ where: { id: { in: tRemarkIds } }, data: { studentName: newFullname } });
      }
      const pRemarkRows = await db.principalRemark.findMany({
        where: { tenantId, studentName: { equals: oldFullname, mode: "insensitive" } },
        select: { id: true, studentName: true },
      });
      const pRemarkIds = pRemarkRows.filter((r) => norm(r.studentName || "") === oldKey).map((r) => r.id);
      if (pRemarkIds.length) {
        await db.principalRemark.updateMany({ where: { id: { in: pRemarkIds } }, data: { studentName: newFullname } });
      }

      // 5) ID-linked records — the data already follows the student, only
      //    the display name stored on each row needs refreshing.
      await db.attendanceRecord.updateMany({ where: { tenantId, studentId: id }, data: { studentName: newFullname } });
      await db.cbtAttempt.updateMany({ where: { tenantId, studentId: id }, data: { studentName: newFullname } });
      await db.submission.updateMany({ where: { tenantId, studentId: id }, data: { studentName: newFullname } });
      await db.payment.updateMany({ where: { tenantId, studentId: id }, data: { studentName: newFullname } });
      // Student login display name.
      await db.user.updateMany({ where: { tenantId, studentId: id }, data: { username: newFullname } });
    }

    const student = await db.student.update({
      where: { id },
      data: {
        fullname: data.fullname,
        gender: data.gender,
        dateOfBirth: data.dateOfBirth,
        class: data.class,
        classRef: data.classRef,
        basic: data.basic,
        department: data.department,
        parentNo: data.parentNo,
        stateOfOrigin: data.stateOfOrigin,
        lga: data.lga,
        homeAddress: data.homeAddress,
        imageUrl: data.imageUrl,
        resultAccess: data.resultAccess,
        // A30-B2 — student portal login toggle (only the two valid values pass through)
        ...(data.portalAccess === "allowed" || data.portalAccess === "blocked"
          ? { portalAccess: data.portalAccess }
          : {}),
        // A38-3 - enrollment status (single re-enroll / graduate action)
        ...(data.status === "active" || data.status === "graduated" ||
          data.status === "transferred" || data.status === "withdrawn"
          ? { status: data.status }
          : {}),
      },
    });

    // Sync imageUrl to User table so report cards and portal pick it up
    if (data.imageUrl !== undefined) {
      await db.user.updateMany({
        where: { studentId: id, tenantId },
        data: { imageUrl: data.imageUrl },
      }).catch(() => { /* silent — user record may not exist */ });
    }

    return NextResponse.json(student);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to update student: ${message}` },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { success: false, message: "Student id is required" },
        { status: 400 }
      );
    }

    // A30-B2 (#5a) — deleting students is an ADMIN-only action.
    // Teachers / class teachers / subject teachers / generic staff are denied.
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
        { success: false, message: "Only the school admin can delete student records." },
        { status: 403 }
      );
    }

    const existing = await db.student.findFirst({ where: { id, tenantId } });
    if (!existing) {
      return NextResponse.json(
        { success: false, message: "Student not found" },
        { status: 404 }
      );
    }

    await db.user.deleteMany({ where: { studentId: id, tenantId } });
    await db.parentStudent.deleteMany({ where: { studentId: id, tenantId } });
    await db.student.delete({ where: { id } });

    return NextResponse.json({ success: true, message: "Student deleted" });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to delete student: ${message}` },
      { status: 500 }
    );
  }
}