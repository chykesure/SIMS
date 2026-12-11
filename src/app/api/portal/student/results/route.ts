import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  countableScores,
  computeTermAttendance,
  loadSubjectDeptMap,
  nameKey,
  pickStudentRemark,
} from "@/lib/results-shared";
// A46: live class + overall positions — no longer dependent on Recompute.
import { computeLiveTermResults, liveKey } from "@/lib/live-results";

function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

function getUserId(request: Request): string {
  return request.headers.get("x-user-id") || "";
}

// GET /api/portal/student/results?session=&term= — Fetch student exam results
export async function GET(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);

    if (!tenantId) {
      return NextResponse.json(
        { success: false, message: "Tenant ID required" },
        { status: 400 }
      );
    }

    if (!userId) {
      return NextResponse.json(
        { success: false, message: "User ID required" },
        { status: 400 }
      );
    }

    // Find user and student
    const user = await db.user.findFirst({
      where: { id: userId, tenantId },
    });

    if (!user || (user.role || "").toUpperCase() !== "STUDENT" || !user.studentId) {
      return NextResponse.json(
        { success: false, message: "Access denied" },
        { status: 403 }
      );
    }

    const student = await db.student.findFirst({
      where: { id: user.studentId, tenantId },
    });

    if (!student) {
      return NextResponse.json(
        { success: false, message: "Student not found" },
        { status: 404 }
      );
    }

    // ── A30-B2 — Portal Access gate ────────────────────────────────────────
    if ((student as { portalAccess?: string }).portalAccess === "blocked") {
      return NextResponse.json(
        { success: false, message: "Your portal access has been disabled by your school. Please contact the school administrator." },
        { status: 403 }
      );
    }

    // ── Results access control ────────────────────────────────────────────
    // resultAccess: "auto" (default) = blocked while fees are outstanding
    //               "allowed" = always allowed | "blocked" = always restricted
    const access = (student.resultAccess || "auto").toLowerCase();
    if (access !== "allowed") {
      // Compute outstanding fees (same engine as /api/portal/student/fees)
      const feeAssignments = await db.feeAssignment.findMany({
        where: {
          tenantId,
          isActive: true,
          OR: [{ className: "all" }, { className: student.class }],
        },
        include: { feeType: { select: { name: true } } },
      });
      const payments = await db.payment.findMany({
        where: { tenantId, studentId: student.id },
        select: { assignmentId: true, amount: true },
      });

      let totalFees = 0;
      let totalPaid = 0;
      const owing: { feeName: string; amount: number; paid: number; balance: number }[] = [];
      for (const fa of feeAssignments) {
        totalFees += fa.amount;
        const paid = payments
          .filter((p) => p.assignmentId === fa.id)
          .reduce((sum, p) => sum + p.amount, 0);
        totalPaid += paid;
        if (paid < fa.amount) {
          owing.push({
            feeName: fa.feeType?.name || "School fee",
            amount: fa.amount,
            paid,
            balance: fa.amount - paid,
          });
        }
      }
      const outstanding = totalFees - totalPaid;

      const isBlocked = access === "blocked" || outstanding > 0;
      if (isBlocked) {
        return NextResponse.json(
          {
            success: false,
            code: "RESULTS_LOCKED",
            message:
              access === "blocked"
                ? "Your result access has been restricted by the school. Please contact the school admin."
                : "Your results are locked because of outstanding school fees.",
            data: {
              student: { fullname: student.fullname, class: student.class, regNo: student.regNo },
              reason: access === "blocked" ? "admin_blocked" : "fees",
              outstanding,
              owing,
            },
          },
          { status: 403 }
        );
      }
    }
    // ── End access control ────────────────────────────────────────────────

    const { searchParams } = new URL(request.url);
    const session = searchParams.get("session") || "";
    const term = searchParams.get("term") || "";

    // Build where clause for exam scores.
    // A46: scores are stored by NAME TEXT (no student id), and the old exact
    // match silently returned nothing when the register used "JOHN OJO" and
    // the student list says "John  Ojo". Fetch the class register for the
    // term, then keep this student's rows with the shared case/space-
    // insensitive name key.
    const scoreWhere: Record<string, unknown> = {
      tenantId,
      class: student.class,
    };
    if (session) scoreWhere.session = session;
    if (term) scoreWhere.term = term;

    // Fetch the class rows, then filter to this student (name-key match)
    const classRows = await db.examScore.findMany({
      where: scoreWhere,
      orderBy: [{ subject: "asc" }],
    });
    const selfKey = nameKey(student.fullname);
    let examScores = classRows.filter((s) => nameKey(s.fullname) === selfKey);

    // ── A42: ONE countable-subject rule (same as the compute API and the
    // printed sheet): drop rows with no marks, keep the latest row per
    // subject, exclude subjects outside the student's department.
    const subjectDeptMap = await loadSubjectDeptMap(tenantId);
    examScores = countableScores(examScores, {
      studentDept: student.department,
      subjectDeptMap,
    });

    if (examScores.length === 0) {
      return NextResponse.json({
        success: true,
        data: {
          student: {
            fullname: student.fullname,
            class: student.class,
            regNo: student.regNo,
            gender: student.gender || "",
            department: student.department || "",
          },
          session: session || "",
          term: term || "",
          scores: [],
          totalScore: 0,
          average: 0,
          subjectsTaken: 0,
          classPosition: null,
          overallPosition: null,
          totalStudents: 0,
          overallTotalStudents: 0,
          nextTermBegins: "",
          signature: null,
          teacherRemark: "",
          principalRemark: "",
          attendance: null,
        },
      });
    }

    const resultSession = session || examScores[0].session;
    const resultTerm = term || examScores[0].term;

    // Calculate totals (A45: round to 2dp — summing floats like 88.4 can
    // produce 879.9999999999999, which must never reach the screen)
    const totalScore = Math.round(examScores.reduce((sum, s) => sum + s.total, 0) * 100) / 100;
    const subjectsTaken = examScores.length;
    const average = subjectsTaken > 0 ? Math.round((totalScore / subjectsTaken) * 100) / 100 : 0;

    // Fetch student record for the on-screen percentage chip
    const studentRecord = await db.studentRecord.findFirst({
      where: {
        tenantId,
        fullname: student.fullname,
        class: student.class,
        session: resultSession,
        term: resultTerm,
      },
    });

    // ── A46: LIVE class + overall positions ─────────────────────────────
    // Computed here from the real score rows of the WHOLE term (same rule as
    // the Admin sheet), so the card never depends on a class having been
    // recomputed — the old stored lookup printed "—" or "0th out of 12".
    //   rank = 1 + number of students with a strictly better AVERAGE
    //   class denominator  = active students in this class
    //   overall denominator = active students in the WHOLE SCHOOL (58)
    const live = await computeLiveTermResults(tenantId, resultSession, resultTerm);
    const liveHit = live.byKey.get(liveKey(student.fullname, student.class));
    const liveClassTotal =
      live.classTotals.get((student.class || "").toLowerCase().trim()) || 0;
    const classPosition = liveHit?.classPosition || null;
    const overallPosition = liveHit?.overallPosition || null;
    const totalStudents = liveClassTotal;
    const overallTotalStudents = live.overallTotal;

    // ── A46: resumption date + principal signature (the same sources the
    // Admin printed sheet uses) so the student printout is IDENTICAL ──
    const [resumption, principalSig] = await Promise.all([
      db.resumption.findFirst({
        where: { tenantId, session: resultSession, term: resultTerm },
      }),
      db.principalSignature.findFirst({ where: { tenantId } }),
    ]);
    const nextTermBegins =
      resumption?.nextTermLabel || resumption?.nextTerm || "";
    const signature = principalSig
      ? { name: principalSig.name || "", imageUrl: principalSig.imageUrl || "" }
      : null;

    // ============================================================
    // COMPUTE SUBJECT RANKS ON-THE-FLY
    // ============================================================
    const allClassScores = await db.examScore.findMany({
      where: {
        tenantId,
        class: student.class,
        session: resultSession,
        term: resultTerm,
      },
      orderBy: { subject: "asc" },
    });

    // Group all class scores by subject, compute ranks
    const subjectScoreMap = new Map<string, { fullname: string; total: number }[]>();
    for (const sc of allClassScores) {
      if (!subjectScoreMap.has(sc.subject)) {
        subjectScoreMap.set(sc.subject, []);
      }
      subjectScoreMap.get(sc.subject)!.push({ fullname: sc.fullname, total: sc.total });
    }

    const computedRanks = new Map<string, { position: number; totalStudents: number }>();
    const studentFullname = student.fullname.toLowerCase();
    for (const [subject, entries] of subjectScoreMap) {
      entries.sort((a, b) => b.total - a.total);
      const totalStudents = entries.length;
      let rank = 1;
      for (let i = 0; i < entries.length; i++) {
        if (i > 0 && entries[i].total < entries[i - 1].total) {
          rank = i + 1;
        }
        if (entries[i].fullname.toLowerCase() === studentFullname) {
          computedRanks.set(subject, { position: rank, totalStudents });
        }
      }
    }

    // Merge computed ranks into scores
    const isJss = student.class.toUpperCase().startsWith("JSS");
    const scoresWithPositions = examScores.map(score => {
      const rankInfo = computedRanks.get(score.subject);
      return {
        id: score.id,
        subject: score.subject,
        firstCa: score.firstCa,
        secondCa: score.secondCa,
        thirdCa: score.thirdCa,
        exam: score.exam,
        total: score.total,
        grade: getGrade(score.total, isJss),
        remark: getRemark(score.total, isJss),
        position: rankInfo?.position || null,
        subjectTotalStudents: rankInfo?.totalStudents || null,
      };
    });

    // Get available sessions and terms for filters
    const distinctSessions = await db.examScore.findMany({
      where: { tenantId, fullname: student.fullname, class: student.class },
      select: { session: true, term: true },
      distinct: ["session", "term"],
      orderBy: { session: "desc" },
    });

    // ── A42: report-card remarks for this student (same ONE lookup rule as
    // the printed sheet — per-student rows only, exact session + term) ──
    const [teacherRows, principalRows] = await Promise.all([
      db.teacherRemark.findMany({
        where: { tenantId, session: resultSession, term: resultTerm },
        orderBy: { createdAt: "desc" },
      }),
      db.principalRemark.findMany({
        where: { tenantId, session: resultSession, term: resultTerm },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    const teacherRemark = pickStudentRemark(teacherRows, student.fullname, resultSession, resultTerm);
    const principalRemark = pickStudentRemark(principalRows, student.fullname, resultSession, resultTerm);

    // ── A42: term attendance for this student (same engine as the printed
    // sheet) — "present out of days school opened" ──
    const attendance = await computeTermAttendance({
      tenantId,
      session: resultSession,
      term: resultTerm,
      klass: student.class,
      studentId: student.id,
    });

    return NextResponse.json({
      success: true,
      data: {
        student: {
          fullname: student.fullname,
          class: student.class,
          regNo: student.regNo,
          gender: student.gender || "",      // A46: same info block as Admin
          department: student.department || "", // A46
        },
        session: resultSession,
        term: resultTerm,
        scores: scoresWithPositions,
        totalScore,
        average,
        subjectsTaken,
        classPosition,
        overallPosition,
        totalStudents,
        overallTotalStudents,
        nextTermBegins, // A46: "Next Term Begins" line, same as Admin sheet
        signature,      // A46: principal signature block, same as Admin sheet
        studentRecord: studentRecord
          ? {
              attendance: studentRecord.attendance,
              subjectsPassed: studentRecord.subjectsPassed,
              subjectsFailed: studentRecord.subjectsFailed,
              percentage: studentRecord.percentage,
            }
          : null,
        teacherRemark,
        principalRemark,
        attendance: {
          present: attendance.present,
          absent: attendance.absent,
          late: attendance.late,
          marked: attendance.marked,
          daysOpened: attendance.daysOpened,
          windowKnown: attendance.windowKnown,
        },
        availableFilters: distinctSessions.map(s => ({ session: s.session, term: s.term })),
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to fetch results: ${message}` },
      { status: 500 }
    );
  }
}

function getGrade(total: number, isJss: boolean): string {
  if (isJss) {
    if (total >= 70) return "A";
    if (total >= 60) return "B";
    if (total >= 50) return "C";
    if (total >= 40) return "P";
    return "F";
  }
  if (total >= 75) return "A1";
  if (total >= 70) return "B2";
  if (total >= 65) return "B3";
  if (total >= 60) return "C4";
  if (total >= 55) return "C5";
  if (total >= 50) return "C6";
  if (total >= 45) return "D7";
  if (total >= 40) return "E8";
  return "F9";
}

function getRemark(total: number, isJss: boolean): string {
  if (isJss) {
    if (total >= 70) return "Excellent";
    if (total >= 60) return "Very Good";
    if (total >= 50) return "Good";
    if (total >= 40) return "Pass";
    return "Fail";
  }
  if (total >= 75) return "Distinction";
  if (total >= 70) return "V.Good";
  if (total >= 65) return "Good";
  if (total >= 60) return "Credit";
  if (total >= 55) return "Credit";
  if (total >= 50) return "Credit";
  if (total >= 45) return "Pass";
  if (total >= 40) return "Pass";
  return "Fail";
}