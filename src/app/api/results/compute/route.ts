//src/app/api/results/compute/route.ts
// A42: this route now uses the SHARED countable-subject rule from
// src/lib/results-shared.ts so the stored average / passed / failed always
// match the subject list printed on the report sheet:
//   - rows with no marks at all (CA + exam = 0) are dropped (they used to
//     be counted as subjects taken, deflating the average and inflating
//     the "Failed" count vs the printed sheet, which hides blank rows)
//   - duplicate subject rows keep only the LATEST entry
//   - subjects whose department does not match the student's department
//     are excluded
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { countableScores, loadSubjectDeptMap, nameKey } from "@/lib/results-shared";

function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

// GET /api/results/compute?session=xxx&class=xxx&term=xxx
export async function GET(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const { searchParams } = new URL(request.url);
    const session = searchParams.get("session");
    const cls = searchParams.get("class");
    const term = searchParams.get("term");

    if (!session || !cls || !term) {
      return NextResponse.json(
        { success: false, message: "Session, class, and term are required" },
        { status: 400 }
      );
    }

    // Fetch school settings for dynamic CA count
    let caCount = 2;
    try {
      const settings = await db.schoolSettings.findFirst({ where: { tenantId } });
      if (settings) caCount = settings.caCount;
    } catch { /* use default */ }

    // Fetch all exam scores for this session/class/term
    const allScores = await db.examScore.findMany({
      where: { tenantId, session, class: cls, term },
      orderBy: { fullname: "asc" },
    });

    // A42 — ONE shared rule for which subject rows count (see results-shared.ts)
    const subjectDeptMap = await loadSubjectDeptMap(tenantId);

    // Fetch students with departments
    const studentsInClass = await db.student.findMany({
      where: { tenantId, class: cls },
      select: { fullname: true, department: true },
    });
    const studentDeptMap = new Map<string, string>();
    const studentNameMap = new Map<string, string>(); // nameKey -> exact Student-table spelling
    for (const s of studentsInClass) {
      const key = nameKey(s.fullname);
      studentDeptMap.set(key, s.department || "");
      if (!studentNameMap.has(key)) studentNameMap.set(key, s.fullname);
    }

    // Group raw rows per student first, then apply the countable rule per student.
    // A42: grouping key = nameKey (case/space-insensitive) — the SAME key the
    // student dept/name maps use, so lookups always hit.
    const rawByStudent = new Map<string, typeof allScores>();
    for (const score of allScores) {
      const key = nameKey(score.fullname);
      const list = rawByStudent.get(key);
      if (list) list.push(score);
      else rawByStudent.set(key, [score]);
    }

    const scores = allScores; // kept for the empty-check below
    const countableByStudent = new Map<string, typeof allScores>();
    for (const [key, rows] of rawByStudent) {
      const stuDept = studentDeptMap.get(key) || "";
      countableByStudent.set(
        key,
        countableScores(rows, { studentDept: stuDept, subjectDeptMap })
      );
    }

    if (scores.length === 0) {
      return NextResponse.json(
        { success: false, message: "No exam scores found for the selected criteria" },
        { status: 404 }
      );
    }

    // Group scores by NORMALIZED student fullname to merge name variations
    // BUT keep the original-case fullname from the first score for storage.
    // Subjects per student = the countable rows computed above (A42).
    const studentMap = new Map<string, { fullname: string; subjects: typeof scores; totalScore: number }>();

    for (const [key, subjects] of countableByStudent) {
      if (subjects.length === 0) continue;
      const first = subjects[0]; // subjects are newest-first; keep an original-case name
      const totalScore = subjects.reduce((sum, s) => sum + (Number(s.total) || 0), 0);
      studentMap.set(key, {
        // Prefer the exact Student-table spelling so downstream exact-name
        // lookups (student portal position fetch etc.) always find the row.
        fullname: studentNameMap.get(key) || first.fullname,
        subjects,
        totalScore,
      });
    }

    // Calculate per-student stats
    interface StudentStats {
      fullname: string;
      totalScore: number;
      subjectsTaken: number;
      subjectsPassed: number;
      subjectsFailed: number;
      average: number;
      percentage: number;
    }

    const studentStats: StudentStats[] = [];
    for (const [, value] of studentMap) {
      // Skip students with zero total score — they have no real scores entered
      if (value.totalScore <= 0) continue;

      const subjectsTaken = value.subjects.length;
      const subjectsPassed = value.subjects.filter((s) => s.total >= 40).length;
      const subjectsFailed = subjectsTaken - subjectsPassed;
      const average = subjectsTaken > 0 ? value.totalScore / subjectsTaken : 0;
      const percentage = average;

      studentStats.push({
        fullname: value.fullname,
        totalScore: value.totalScore,
        subjectsTaken,
        subjectsPassed,
        subjectsFailed,
        average: Math.round(average * 100) / 100,
        percentage: Math.round(percentage * 100) / 100,
      });
    }

    if (studentStats.length === 0) {
      return NextResponse.json(
        { success: false, message: "No valid scores found for the selected criteria" },
        { status: 404 }
      );
    }

    // Sort by totalScore descending to determine class positions
    studentStats.sort((a, b) => b.totalScore - a.totalScore);

    const classArmTotal = studentStats.length;

    // DELETE all existing StudentRecords for this session/class/term
    // to prevent duplicate accumulation from name variations or stale data
    await db.studentRecord.deleteMany({
      where: { tenantId, session, class: cls, term },
    });

    // Assign class positions (handle ties) and create fresh records
    let currentPosition = 1;
    for (let i = 0; i < studentStats.length; i++) {
      if (i > 0 && studentStats[i].totalScore < studentStats[i - 1].totalScore) {
        currentPosition = i + 1;
      }

      const stat = studentStats[i];

      await db.studentRecord.create({
        data: {
          tenantId,
          session,
          class: cls,
          classRef: "",
          term,
          fullname: stat.fullname,
          totalScore: stat.totalScore,
          average: stat.average,
          percentage: stat.percentage,
          subjectsTaken: stat.subjectsTaken,
          subjectsPassed: stat.subjectsPassed,
          subjectsFailed: stat.subjectsFailed,
          classPosition: currentPosition,
          overallPosition: 0,
          totalStudents: classArmTotal,
        },
      });
    }

    // COMPUTE OVERALL POSITION across the WHOLE SCHOOL (A45)
    // Was: ranked only across the class ARMS of the same class level
    // (e.g. "SSS 3 A" vs "SSS 3 B"). Now EVERY student holding a record for
    // this session+term is ranked by AVERAGE, which is fair across classes
    // with different subject counts; equal averages share the same rank.
    const allSchoolRecords = await db.studentRecord.findMany({
      where: { tenantId, session, term },
      orderBy: { average: "desc" },
    });

    let overallPos = 1;
    for (let i = 0; i < allSchoolRecords.length; i++) {
      const cur = Math.round((allSchoolRecords[i].average || 0) * 100) / 100;
      if (i > 0) {
        const prev = Math.round((allSchoolRecords[i - 1].average || 0) * 100) / 100;
        if (cur < prev) overallPos = i + 1;
      }

      await db.studentRecord.update({
        where: { id: allSchoolRecords[i].id },
        data: {
          overallPosition: overallPos,
        },
      });
    }

    // Fetch all created records
    const records = await db.studentRecord.findMany({
      where: { tenantId, session, class: cls, term },
      orderBy: { classPosition: "asc" },
    });

    return NextResponse.json({
      success: true,
      message: `Computed results for ${classArmTotal} students`,
      totalStudents: classArmTotal,
      records,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to compute results: ${message}` },
      { status: 500 }
    );
  }
}

function extractClassBase(cls: string): string {
  const match = cls.match(/^(JSS\d|SSS\d)/i);
  return match ? match[1].toUpperCase() : "";
}