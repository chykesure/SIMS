// src/app/api/cbt/exams/[id]/export/route.ts
// Export the exam's participants with their scores & percentages as CSV.
// One row per student (best submitted attempt). The file is UTF-8 with a BOM
// so Excel opens it cleanly (special characters in names stay readable) —
// no extra npm dependency needed.

import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole, jsonError } from "@/lib/cbt";

/** Escape a value for CSV (quotes, commas, line breaks) */
function csvCell(value: unknown): string {
  const s = String(value ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function fmtPct(score: number, totalMarks: number): string {
  if (!(totalMarks > 0)) return "0";
  return (Math.round((score / totalMarks) * 1000) / 10).toFixed(1);
}

function fmtDate(d: Date | null): string {
  if (!d) return "";
  return new Date(d).toLocaleString("en-NG", {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) return jsonError("Access denied", 403);

    const exam = await db.cbtExam.findFirst({ where: { id, tenantId } });
    if (!exam) return jsonError("Exam not found", 404);

    const attempts = await db.cbtAttempt.findMany({
      where: { tenantId, examId: id },
      orderBy: [{ studentName: "asc" }, { attemptNo: "asc" }],
    });

    // Aggregate per student: best submitted attempt wins, plus attempt count & live status
    const perStudent = new Map<
      string,
      {
        name: string;
        attempts: number;
        inProgress: boolean;
        best: { score: number; totalMarks: number; attemptNo: number; submittedAt: Date | null; autoSubmitted: boolean } | null;
      }
    >();

    for (const a of attempts) {
      let row = perStudent.get(a.studentId);
      if (!row) {
        row = { name: a.studentName || a.studentId, attempts: 0, inProgress: false, best: null };
        perStudent.set(a.studentId, row);
      }
      row.attempts++;
      if (a.status === "IN_PROGRESS") {
        row.inProgress = true;
        continue;
      }
      const better =
        !row.best ||
        a.score > row.best.score ||
        (a.score === row.best.score && a.attemptNo > row.best.attemptNo);
      if (better) {
        row.best = {
          score: a.score,
          totalMarks: a.totalMarks,
          attemptNo: a.attemptNo,
          submittedAt: a.submittedAt,
          autoSubmitted: a.autoSubmitted,
        };
      }
    }

    const rows = [...perStudent.values()].sort((a, b) => a.name.localeCompare(b.name));

    const lines: string[] = [
      ["S/N", "Student Name", "Class", "Subject", "Exam", "Session", "Term", "Attempts Used", "Status", "Score", "Out of", "Percentage (%)", "Best Attempt", "Submitted At", "Notes"]
        .map(csvCell)
        .join(","),
    ];

    rows.forEach((r, i) => {
      const status = r.best ? "Submitted" : r.inProgress ? "In progress" : "Not submitted";
      lines.push(
        [
          i + 1,
          r.name,
          exam.class,
          exam.subject,
          exam.title,
          exam.session,
          exam.term,
          r.attempts,
          status,
          r.best ? String(r.best.score) : "",
          r.best ? String(r.best.totalMarks) : "",
          r.best ? fmtPct(r.best.score, r.best.totalMarks) : "",
          r.best ? `#${r.best.attemptNo}` : "",
          r.best ? fmtDate(r.best.submittedAt) : "",
          r.best?.autoSubmitted ? "Auto-submitted (time up)" : "",
        ]
          .map(csvCell)
          .join(",")
      );
    });

    // UTF-8 BOM so Excel displays accented/special characters correctly
    const csv = "\uFEFF" + lines.join("\r\n");
    const safeName = `${exam.title} - ${exam.class} - results`
      .replace(/[^a-zA-Z0-9 -]/g, "")
      .replace(/\s+/g, " ")
      .trim();

    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeName}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return jsonError(`Failed to export results: ${message}`, 500);
  }
}