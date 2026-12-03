import { NextResponse } from "next/server";
import { db } from "@/lib/db";

// --- Student attendance summary for the printed report sheet ----------------
// GET ?session=&term=&class=&fullname=
//
// Nigerian report cards show "School opened X days - Present Y - Absent Z".
// The "days opened" figure is manual (Resumption.noSchoolOpen), but the
// Present/Absent/Late figures come from the Attendance module. Attendance
// registers are stored by DATE only, so the term window is derived from the
// Resumption record the school already keeps per session + term:
//   term start = openTerm     ("2026-09-14", "14/09/2026", "14th September 2026" ...)
//   term end   = nextTerm / nextTermLabel (the day the NEXT term begins, exclusive)
// When only one boundary parses, the other is inferred (end missing -> count
// up to today, capped at 120 days; start missing -> 91 days before the end).
// Registers marked as the daily class register (subject = "") are used; if
// none exist in the window, per-subject registers are used as a fallback and
// de-duplicated per day.

function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};

function monthFromWord(word: string): number | undefined {
  const w = word.toLowerCase().replace(/\./g, "");
  return MONTHS[w.slice(0, 4)] ?? MONTHS[w.slice(0, 3)];
}

/** Parse the common date styles schools type into the resumption fields. */
function parseFlexibleDate(raw: string): Date | null {
  const s = (raw || "").trim();
  if (!s) return null;

  // ISO: 2026-09-14 (optionally with time / weekday prefix)
  let m = /(?:[A-Za-z]{3,9},\s+)?(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));

  // 14/09/2026 | 14-09-2026 | 14.09.2026 (day-first; swap if impossible)
  m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(s);
  if (m) {
    let day = +m[1];
    let month = +m[2];
    let year = +m[3];
    if (year < 100) year += 2000;
    if (month > 12 && day <= 12) {
      const tmp = day; day = month; month = tmp;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date(Date.UTC(year, month - 1, day));
    }
    return null;
  }

  // 14th September 2026 | 14 September, 2026 (optional weekday prefix)
  m = /^(?:[A-Za-z]{3,9},\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(s);
  if (m) {
    const mo = monthFromWord(m[2]);
    if (mo !== undefined) return new Date(Date.UTC(+m[3], mo, +m[1]));
    return null;
  }

  // September 14th, 2026 | Sep 14 2026 (optional weekday prefix)
  m = /^(?:[A-Za-z]{3,9},\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(s);
  if (m) {
    const mo = monthFromWord(m[1]);
    if (mo !== undefined) return new Date(Date.UTC(+m[3], mo, +m[2]));
    return null;
  }

  return null;
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const { searchParams } = new URL(request.url);
    const session = searchParams.get("session")?.trim() || "";
    const term = searchParams.get("term")?.trim() || "";
    const klass = searchParams.get("class")?.trim() || "";
    const fullname = searchParams.get("fullname")?.trim() || "";

    if (!tenantId || !session || !term || !klass || !fullname) {
      return NextResponse.json(
        { success: false, message: "Session, term, class and fullname are required" },
        { status: 400 }
      );
    }

    const student = await db.student.findFirst({
      where: { tenantId, fullname },
      select: { id: true },
    });

    const resumption = await db.resumption.findFirst({
      where: { tenantId, session, term },
    });

    // Resolve the term window from the resumption dates the school entered.
    let start = parseFlexibleDate(resumption?.openTerm || "");
    let end = parseFlexibleDate(resumption?.nextTerm || "") ||
      parseFlexibleDate(resumption?.nextTermLabel || "");
    if (start && end && end.getTime() <= start.getTime()) end = null;

    if (start && !end) {
      const today = new Date();
      const capped = new Date(start.getTime() + 120 * 24 * 60 * 60 * 1000);
      const tomorrowUtc = new Date(
        Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) +
        24 * 60 * 60 * 1000
      );
      end = tomorrowUtc.getTime() < capped.getTime() ? tomorrowUtc : capped;
    } else if (!start && end) {
      start = new Date(end.getTime() - 91 * 24 * 60 * 60 * 1000);
    }

    const windowKnown = !!(start && end);

    let present = 0;
    let absent = 0;
    let late = 0;
    let excused = 0;

    if (student && windowKnown) {
      const sessionWhere: Record<string, unknown> = {
        tenantId,
        class: klass,
        date: { gte: start, lt: end },
      };

      // Daily class registers first; fall back to per-subject registers.
      let sessions = await db.attendanceSession.findMany({
        where: { ...sessionWhere, subject: "" },
        orderBy: [{ date: "asc" }, { createdAt: "asc" }],
        select: {
          date: true,
          records: {
            where: { studentId: student.id },
            select: { status: true },
          },
        },
      });
      if (sessions.length === 0) {
        sessions = await db.attendanceSession.findMany({
          where: sessionWhere,
          orderBy: [{ date: "asc" }, { createdAt: "asc" }],
          select: {
            date: true,
            records: {
              where: { studentId: student.id },
              select: { status: true },
            },
          },
        });
      }

      // One status per calendar day (first register of the day wins).
      const byDate = new Map<string, string>();
      for (const sess of sessions) {
        const day = isoDay(new Date(sess.date));
        if (byDate.has(day)) continue;
        const rec = sess.records[0];
        if (rec) byDate.set(day, String(rec.status));
      }

      for (const status of byDate.values()) {
        if (status === "PRESENT") present += 1;
        else if (status === "ABSENT") absent += 1;
        else if (status === "LATE") late += 1;
        else if (status === "EXCUSED") excused += 1;
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        present,
        absent,
        late,
        excused,
        marked: present + absent + late + excused,
        windowKnown,
        windowStart: start ? isoDay(start) : null,
        windowEnd: end ? isoDay(end) : null,
        daysOpened: resumption?.noSchoolOpen ?? 0,
      },
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to load attendance: ${message}` },
      { status: 500 }
    );
  }
}
