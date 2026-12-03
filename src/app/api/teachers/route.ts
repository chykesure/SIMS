import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

function getTenantId(request: NextRequest): string {
  return request.headers.get("x-tenant-id") || "";
}

export async function GET(request: NextRequest) {
  try {
    const tenantId = getTenantId(request);
    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q")?.trim() || "";

    const where: Record<string, unknown> = { tenantId };
    if (q) {
      where.OR = [
        { fullname: { contains: q } },
        { subject: { contains: q } },
        { email: { contains: q } },
        { recoveryEmail: { contains: q } },
        { phone: { contains: q } },
      ];
    }

    const teachers = await db.teacher.findMany({
      where,
      orderBy: { fullname: "asc" },
    });

    return NextResponse.json(
      { success: true, data: teachers },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to fetch teachers: ${message}` },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const tenantId = getTenantId(request);
    const body = await request.json();
    const { fullname, subject, classes, gender, phone, email, recoveryEmail, address } = body;

    if (!fullname?.trim()) {
      return NextResponse.json(
        { success: false, message: "Fullname is required" },
        { status: 400 }
      );
    }

    // Plan limit check (staff accounts only - student/parent login rows are
    // not "users"; the plan quota covers admins, teachers, bursars and other
    // staff logins). Creating a teacher auto-creates a User login, so the
    // teacher flow must respect the same ceiling as the Users page. The check
    // runs below AFTER the email is resolved and is skipped when that email
    // already owns a login (re-adding a teacher profile for an existing
    // account consumes no new user slot).
    // Generate email if not provided
    let teacherEmail = email?.trim() || "";
    if (!teacherEmail) {
      const nameParts = fullname.trim().toLowerCase().split(" ");
      const first = nameParts[0] || "teacher";
      const last = nameParts.length > 1 ? nameParts[nameParts.length - 1] : "";
      teacherEmail = last ? `${first}.${last}@school.sims.ng` : `${first}@school.sims.ng`;
    }

    const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
    const emailOwner = await db.user.findFirst({
      where: { tenantId, email: teacherEmail },
      select: { id: true },
    });
    if (tenant && !emailOwner) {
      const staffUserCount = await db.user.count({
        where: { tenantId, studentId: null, parentId: null },
      });
      if (staffUserCount >= tenant.maxUsers) {
        return NextResponse.json(
          {
            success: false,
            message: `User limit reached (${tenant.maxUsers}). Your ${tenant.plan || "Basic"} plan allows ${tenant.maxUsers} staff accounts. Upgrade your plan to add more teachers.`,
            code: "PLAN_LIMIT",
          },
          { status: 403 }
        );
      }
    }

    const teacher = await db.teacher.create({
      data: {
        tenantId,
        fullname: fullname.trim(),
        subject: subject?.trim() || "",
        classes: classes?.trim() || "", // A30-B2 — comma-joined class titles ("" = can mark any class)
        gender: gender?.trim() || "",
        phone: phone?.trim() || "",
        email: teacherEmail,
        recoveryEmail: recoveryEmail?.trim() || "",
        address: address?.trim() || "",
        active: "Yes",
        imageUrl: "",
      },
    });

    // Auto-create User login account for the teacher
    const defaultPassword = "teacher123";

    if (!emailOwner) {
      await db.user.create({
        data: {
          tenantId,
          email: teacherEmail,
          username: fullname.trim(),
          password: defaultPassword,
          role: "Teacher",
          teacherId: teacher.id,
          recoveryEmail: recoveryEmail?.trim() || "",
          imageUrl: "",
        },
      });
    }

    return NextResponse.json(
      {
        success: true,
        message: "Teacher created successfully",
        data: teacher,
        credentials: {
          loginId: teacherEmail,
          defaultPassword,
        },
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to create teacher: ${message}` },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const tenantId = getTenantId(request);
    const body = await request.json();
    const { id, fullname, subject, classes, gender, phone, email, recoveryEmail, address, active } = body;

    if (!id?.trim()) {
      return NextResponse.json(
        { success: false, message: "Teacher ID is required" },
        { status: 400 }
      );
    }

    const existing = await db.teacher.findFirst({ where: { id, tenantId } });
    if (!existing) {
      return NextResponse.json(
        { success: false, message: "Teacher not found" },
        { status: 404 }
      );
    }

    const teacher = await db.teacher.update({
      where: { id },
      data: {
        fullname: fullname?.trim() ?? existing.fullname,
        subject: subject?.trim() ?? existing.subject,
        classes: classes?.trim() ?? existing.classes, // A30-B2 — teacher's classes for attendance restriction
        gender: gender?.trim() ?? existing.gender,
        phone: phone?.trim() ?? existing.phone,
        email: email?.trim() ?? existing.email,
        recoveryEmail: recoveryEmail?.trim() ?? existing.recoveryEmail,
        address: address?.trim() ?? existing.address,
        active: active ?? existing.active,
      },
    });

    // Also update recovery email on the linked User account
    if (recoveryEmail !== undefined) {
      await db.user.updateMany({
        where: { teacherId: id, tenantId },
        data: { recoveryEmail: recoveryEmail.trim() },
      });
    }

    return NextResponse.json(
      { success: true, message: "Teacher updated successfully", data: teacher },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to update teacher: ${message}` },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const tenantId = getTenantId(request);
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id")?.trim();

    if (!id) {
      return NextResponse.json(
        { success: false, message: "Teacher ID is required" },
        { status: 400 }
      );
    }

    const existing = await db.teacher.findFirst({ where: { id, tenantId } });
    if (!existing) {
      return NextResponse.json(
        { success: false, message: "Teacher not found" },
        { status: 404 }
      );
    }

    // Find the associated User account first
    const associatedUser = await db.user.findFirst({
      where: { teacherId: id, tenantId },
      select: { id: true },
    });

    // Delete login history for this user (foreign key blocks user deletion otherwise)
    if (associatedUser) {
      await db.loginHistory.deleteMany({
        where: { userId: associatedUser.id },
      });
      // Now delete the User account
      await db.user.deleteMany({ where: { teacherId: id, tenantId } });
    }

    await db.teacher.delete({ where: { id } });

    return NextResponse.json(
      { success: true, message: "Teacher deleted successfully" },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to delete teacher: ${message}` },
      { status: 500 }
    );
  }
}