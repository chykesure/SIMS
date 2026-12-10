// src/lib/results-shared.ts
// A42 — ONE set of rules shared by every report surface (compute API,
// printed sheet, performance table, student portal) so the numbers always
// tally:
//   1. countableScores()  — which subject rows count toward average /
//                            passed / failed
//   2. computeTermAttendance() — Present/Absent figures + "days school
//                            opened" for the report sheet
//   3. pickStudentRemark()  — the ONE remark lookup rule (per-student rows
//                            only, exact session + term, name-normalized)

import { db } from "@/lib/db";

/* ------------------------------------------------------------------ */
/*  Name matching                                                      */
/* ------------------------------------------------------------------ */

/** Case/space-insensitive name key so "John Ojo" and "JOHN  OJO" match. */
export function nameKey(name: string): string {
  return (name || "").toLowerCase().replace(/\s+/g, " ").trim();
}

/* ------------------------------------------------------------------ */
/*  1. Countable scores — the ONE subject rule                         */
/* ------------------------------------------------------------------ */
/*
  A score row counts toward a student's report when:
    a) it carries at least one mark (any CA or the exam > 0). Blank rows
       are hidden on the printed sheet, so they must not drag the average
       down or inflate the "Failed" count.
    b) it is the LATEST row for its subject (re-entered subjects must not
       be counted twice).
    c) the subject's department matches the student's department.
       Subjects with no department are common (everyone takes them);
       students with no department (junior classes) take every subject.
*/

export interface ScoreLike {
  subject: string;
  fullname?: string;
  firstCa?: number;
  secondCa?: number;
  thirdCa?: number;
  exam?: number;
  total?: number;
  createdAt?: Date | string;
}

export function isZeroScore(sc: ScoreLike): boolean {
  const ca =
    (Number(sc.firstCa) || 0) +
    (Number(sc.secondCa) || 0) +
    (Number(sc.thirdCa) || 0);
  const exam = Number(sc.exam) || 0;
  return ca <= 0 && exam <= 0;
}

export function buildSubjectDeptMap(
  subjects: { name: string; department: string }[]
): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of subjects) {
    const dept = (s.department || "").trim().toLowerCase();
    if (dept) map.set((s.name || "").toLowerCase().trim(), dept);
  }
  return map;
}

export async function loadSubjectDeptMap(
  tenantId: string
): Promise<Map<string, string>> {
  const subjects = await db.subject.findMany({
    where: { tenantId },
    select: { name: true, department: true },
  });
  return buildSubjectDeptMap(subjects);
}

export function countableScores<T extends ScoreLike>(
  rows: T[],
  opts: {
    studentDept?: string | null;
    subjectDeptMap?: Map<string, string> | null;
  } = {}
): T[] {
  // a) drop blank rows
  const kept = rows.filter((sc) => !isZeroScore(sc));

  // b) dedupe by subject, keeping the LATEST row (newest createdAt wins)
  kept.sort((x, y) => {
    const tx = x.createdAt ? new Date(x.createdAt).getTime() : 0;
    const ty = y.createdAt ? new Date(y.createdAt).getTime() : 0;
    return ty - tx;
  });
  const seen = new Set<string>();
  const deduped: T[] = [];
  for (const sc of kept) {
    const key = (sc.subject || "").toLowerCase().trim();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(sc);
  }

  // c) department filter
  const deptMap = opts.subjectDeptMap;
  const stuDept = (opts.studentDept || "").toLowerCase().trim();
  if (!deptMap || deptMap.size === 0 || !stuDept) return deduped;
  return deduped.filter((sc) => {
    const subjDept = deptMap.get((sc.subject || "").toLowerCase().trim());
    if (!subjDept) return true; // common subject — everyone takes it
    return subjDept === stuDept;
  });
}

/* ------------------------------------------------------------------ */
/*  2. Term attendance for the report sheet                            */
/* ------------------------------------------------------------------ */
/*
  Nigerian report cards show "School opened X days - Present Y - Absent Z".
  "Days opened" is manual (Resumption.noSchoolOpen); Present/Absent come
  from the Attendance module. Registers are stored by DATE, so the term
  window is derived from the Resumption record (openTerm / nextTerm).
  One status per calendar day (first register of the day wins).
*/

export interface TermAttendanceSummary {
  present: number;
  absent: number;
  late: number;
  excused: number;
  marked: number;
  windowKnown: boolean;
  windowStart: string | null;
  windowEnd: string | null;
  daysOpened: number;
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
export function parseFlexibleDate(raw: string): Date | null {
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

function emptyAttendance(daysOpened = 0): TermAttendanceSummary {
  return {
    present: 0,
    absent: 0,
    late: 0,
    excused: 0,
    marked: 0,
    windowKnown: false,
    windowStart: null,
    windowEnd: null,
    daysOpened,
  };
}

/**
 * Attendance figures for one student over one term.
 * Pass studentId when the caller already knows it (portal); otherwise the
 * student is resolved by case/space-insensitive name inside the class, so
 * "JOHN OJO" vs "John  Ojo" can never silently zero the figures again.
 */
export async function computeTermAttendance(params: {
  tenantId: string;
  session: string;
  term: string;
  klass: string;
  studentId?: string;
  fullname?: string;
}): Promise<TermAttendanceSummary> {
  const { tenantId, session, term, klass } = params;

  // Resolve the student (id preferred; robust name fallback within class)
  let studentId = (params.studentId || "").trim();
  if (!studentId && params.fullname) {
    const key = nameKey(params.fullname);
    const candidates = await db.student.findMany({
      where: { tenantId, class: klass },
      select: { id: true, fullname: true },
    });
    const hit = candidates.find((s) => nameKey(s.fullname) === key);
    if (hit) studentId = hit.id;
  }

  const resumption = await db.resumption.findFirst({
    where: { tenantId, session, term },
  });
  const daysOpened = resumption?.noSchoolOpen ?? 0;

  // Term window from the resumption dates the school entered.
  let start = parseFlexibleDate(resumption?.openTerm || "");
  let end =
    parseFlexibleDate(resumption?.nextTerm || "") ||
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
  if (!studentId || !start || !end) {
    return {
      ...emptyAttendance(daysOpened),
      windowKnown,
      windowStart: start ? isoDay(start) : null,
      windowEnd: end ? isoDay(end) : null,
    };
  }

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
        where: { studentId },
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
          where: { studentId },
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

  let present = 0;
  let absent = 0;
  let late = 0;
  let excused = 0;
  for (const status of byDate.values()) {
    if (status === "PRESENT") present += 1;
    else if (status === "ABSENT") absent += 1;
    else if (status === "LATE") late += 1;
    else if (status === "EXCUSED") excused += 1;
  }

  return {
    present,
    absent,
    late,
    excused,
    marked: present + absent + late + excused,
    windowKnown,
    windowStart: isoDay(start),
    windowEnd: isoDay(end),
    daysOpened,
  };
}

/* ------------------------------------------------------------------ */
/*  3. Per-student remark lookup — the ONE rule                        */
/* ------------------------------------------------------------------ */
/*
  A remark row belongs to a student ONLY when:
    - the row carries a student name that matches (case/space-insensitive);
      generic bank rows (no student name) are dropdown templates for the
      remarks dialog and must NEVER appear as a student's remark,
    - session and term match exactly (trimmed, case-insensitive) — the old
      loose "term includes" matching let one term's remark shadow another,
    - and the NEWEST matching row wins.
*/
export interface RemarkRowLike {
  session?: string | null;
  term?: string | null;
  studentName?: string | null;
  remark?: string | null;
  createdAt?: Date | string;
}

export function pickStudentRemark<T extends RemarkRowLike>(
  rows: T[],
  fullname: string,
  session: string,
  term: string
): string {
  const key = nameKey(fullname);
  if (!key) return "";
  const sess = (session || "").trim().toLowerCase();
  const trm = (term || "").trim().toLowerCase();

  const hits = rows
    .filter((r) => (r.studentName || "").trim() !== "")
    .filter((r) => (r.session || "").trim().toLowerCase() === sess)
    .filter((r) => (r.term || "").trim().toLowerCase() === trm)
    .filter((r) => nameKey(r.studentName || "") === key)
    .sort(
      (a, b) =>
        (b.createdAt ? new Date(b.createdAt).getTime() : 0) -
        (a.createdAt ? new Date(a.createdAt).getTime() : 0)
    );

  return hits[0]?.remark?.trim() || "";
}
