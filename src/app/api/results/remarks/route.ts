import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { nameKey, pickStudentRemark } from "@/lib/results-shared";

// --- Report card remarks: bulk read + bulk save -----------------------------
// Powers the "Report Card Remarks" dialog on the Results page:
//   GET  ?session=&term=&class=  -> every student of the class with their
//                                   saved teacher/principal remark (grid tab)
//   GET  ?session=&term=&class=&fullname=  -> A42 single-student mode:
//                                   just that student's teacherRemark /
//                                   principalRemark, using the ONE shared
//                                   lookup rule (pickStudentRemark) so what
//                                   the dialog saves is EXACTLY what the
//                                   printed sheet and the student portal show
//   POST { session, term, entries:[{ studentName, teacherRemark,
//                                   principalRemark }] } -> upsert each row
//
// Rows live in the existing TeacherRemark / PrincipalRemark tables (keyed by
// session + term + studentName), exactly what the printed report card reads,
// so anything saved here shows up immediately on the sheet.

function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

// nameKey + pickStudentRemark come from @/lib/results-shared (A42)

interface EntryInput {
  studentName?: string;
  teacherRemark?: string;
  principalRemark?: string;
}

export async function GET(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const { searchParams } = new URL(request.url);
    const session = searchParams.get("session")?.trim() || "";
    const term = searchParams.get("term")?.trim() || "";
    const klass = searchParams.get("class")?.trim() || "";

    if (!tenantId) {
      return NextResponse.json(
        { success: false, message: "Tenant ID is required" },
        { status: 400 }
      );
    }
    if (!session || !term || !klass) {
      return NextResponse.json(
        { success: false, message: "Session, term and class are required" },
        { status: 400 }
      );
    }

    const fullname = searchParams.get("fullname")?.trim() || "";

    /* ---- A42: single-student mode (used by the printed report card) ---- */
    if (fullname) {
      const [teacherRows, principalRows] = await Promise.all([
        db.teacherRemark.findMany({
          where: { tenantId, session, term },
          orderBy: { createdAt: "desc" },
        }),
        db.principalRemark.findMany({
          where: { tenantId, session, term },
          orderBy: { createdAt: "desc" },
        }),
      ]);

      return NextResponse.json({
        success: true,
        data: {
          session,
          term,
          class: klass,
          fullname,
          teacherRemark: pickStudentRemark(teacherRows, fullname, session, term),
          principalRemark: pickStudentRemark(principalRows, fullname, session, term),
        },
      });
    }

    const [students, teacherRows, principalRows] = await Promise.all([
      db.student.findMany({
        where: { tenantId, class: klass },
        orderBy: { fullname: "asc" },
        select: { id: true, fullname: true, regNo: true },
      }),
      db.teacherRemark.findMany({
        where: { tenantId, session, term },
        orderBy: { createdAt: "desc" },
        select: { studentName: true, remark: true, createdAt: true },
      }),
      db.principalRemark.findMany({
        where: { tenantId, session, term },
        orderBy: { createdAt: "desc" },
        select: { studentName: true, remark: true, createdAt: true },
      }),
    ]);

    // First hit per student wins (rows are newest-first).
    const teacherMap = new Map<string, string>();
    for (const r of teacherRows) {
      const key = nameKey(r.studentName || "");
      if (key && !teacherMap.has(key)) teacherMap.set(key, r.remark);
    }
    const principalMap = new Map<string, string>();
    for (const r of principalRows) {
      const key = nameKey(r.studentName || "");
      if (key && !principalMap.has(key)) principalMap.set(key, r.remark);
    }

    const studentsOut = students.map((s) => ({
      id: s.id,
      regNo: s.regNo,
      fullname: s.fullname,
      teacherRemark: teacherMap.get(nameKey(s.fullname)) || "",
      principalRemark: principalMap.get(nameKey(s.fullname)) || "",
    }));

    return NextResponse.json({
      success: true,
      data: { session, term, class: klass, students: studentsOut },
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to load remarks: ${message}` },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    if (!tenantId) {
      return NextResponse.json(
        { success: false, message: "Tenant ID is required" },
        { status: 400 }
      );
    }

    const body = await request.json();
    const { session, term, entries } = body as {
      session?: string;
      term?: string;
      entries?: EntryInput[];
    };

    if (!session || !term) {
      return NextResponse.json(
        { success: false, message: "Session and term are required" },
        { status: 400 }
      );
    }
    if (!Array.isArray(entries) || entries.length === 0) {
      return NextResponse.json(
        { success: false, message: "No remark entries supplied" },
        { status: 400 }
      );
    }
    if (entries.length > 2000) {
      return NextResponse.json(
        { success: false, message: "Too many entries (max 2000 per save)" },
        { status: 400 }
      );
    }

    let updated = 0;
    let cleared = 0;
    let skipped = 0;

    for (const entry of entries) {
      const studentName = (entry.studentName || "").trim();
      if (!studentName) {
        skipped += 1;
        continue;
      }
      const teacherText = (entry.teacherRemark || "").trim();
      const principalText = (entry.principalRemark || "").trim();

      // Teacher remark: upsert when text given, clear the row when blank.
      if (teacherText) {
        const existing = await db.teacherRemark.findFirst({
          where: { tenantId, session, term, studentName },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });
        if (existing) {
          await db.teacherRemark.update({
            where: { id: existing.id },
            data: { remark: teacherText },
          });
        } else {
          await db.teacherRemark.create({
            data: { tenantId, session, term, studentName, remark: teacherText },
          });
        }
        updated += 1;
      } else {
        const gone = await db.teacherRemark.deleteMany({
          where: { tenantId, session, term, studentName },
        });
        cleared += gone.count;
      }

      // Principal remark: same rules.
      if (principalText) {
        const existing = await db.principalRemark.findFirst({
          where: { tenantId, session, term, studentName },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });
        if (existing) {
          await db.principalRemark.update({
            where: { id: existing.id },
            data: { remark: principalText },
          });
        } else {
          await db.principalRemark.create({
            data: {
              tenantId,
              session,
              term,
              studentName,
              remark: principalText,
            },
          });
        }
        updated += 1;
      } else {
        const gone = await db.principalRemark.deleteMany({
          where: { tenantId, session, term, studentName },
        });
        cleared += gone.count;
      }
    }

    return NextResponse.json({
      success: true,
      message: `Remarks saved for ${entries.length - skipped} student(s)`,
      updated,
      cleared,
      skipped,
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to save remarks: ${message}` },
      { status: 500 }
    );
  }
}
