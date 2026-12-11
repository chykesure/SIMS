// src/lib/live-results.ts
// A46 — LIVE result figures computed straight from the score rows.
//
// WHY: the stored StudentRecord / ClassPosition tables are only refreshed by
// "Recompute" (or created by the previous-scores import), so they can be:
//   - STALE  → a class that was never recomputed prints "0th out of 12"
//   - GHOST  → a record-only import (previous scores without subject rows)
//              made report cards show an Average / Grade with NO subjects
//
// Every report surface now ranks students LIVE for the requested term:
//   - per-student total / average / passed / failed using the SAME countable
//     subject rule as everywhere else (results-shared.ts)
//   - class position   = rank by AVERAGE inside the student's class
//   - overall position = rank by AVERAGE across the WHOLE SCHOOL
//   - "out of" figures = ACTIVE students (per class / whole school, e.g. 58)
//
// Nothing here writes to the database. The Recompute flow keeps feeding the
// stored tables (broadsheet, cumulative history), but the cards no longer
// depend on them — so a class that was never recomputed can never print a
// wrong or missing position again, and both portals always agree.

import { db } from "@/lib/db";
import { countableScores, loadSubjectDeptMap, nameKey } from "@/lib/results-shared";

export interface LiveStudentResult {
  fullname: string;
  class: string;
  subjectsTaken: number;
  subjectsPassed: number;
  subjectsFailed: number;
  totalScore: number;
  average: number;
  classPosition: number; // 0 = not ranked (no countable scores)
  overallPosition: number; // 0 = not ranked (no countable scores)
}

export interface LiveTermResults {
  overallTotal: number; // active students in the WHOLE school
  classTotals: Map<string, number>; // class (lowercased) -> active students
  byKey: Map<string, LiveStudentResult>; // liveKey(fullname, class) -> summary
}

/** Stable map key: name (case/space-insensitive) + class, so same-name
 *  students in different classes never share or swap rows. */
export function liveKey(fullname: string, klass: string): string {
  return `${nameKey(fullname)}||${(klass || "").toLowerCase().trim()}`;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One pass over the term's score rows + the active student list.
 * Cheap for a whole school (58 students ≈ a few hundred score rows).
 */
export async function computeLiveTermResults(
  tenantId: string,
  session: string,
  term: string
): Promise<LiveTermResults> {
  const [scores, students, subjectDeptMap] = await Promise.all([
    db.examScore.findMany({
      where: { tenantId, session, term },
      select: {
        fullname: true,
        class: true,
        subject: true,
        firstCa: true,
        secondCa: true,
        thirdCa: true,
        exam: true,
        total: true,
        createdAt: true,
      },
    }),
    db.student.findMany({
      where: { tenantId, status: "active" },
      select: { fullname: true, class: true, department: true },
    }),
    loadSubjectDeptMap(tenantId),
  ]);

  const classTotals = new Map<string, number>();
  for (const s of students) {
    const k = (s.class || "").toLowerCase().trim();
    classTotals.set(k, (classTotals.get(k) || 0) + 1);
  }
  const overallTotal = students.length;

  // Group raw score rows per student (name + class scoped).
  const rowsByStudent = new Map<string, (typeof scores)[number][]>();
  for (const row of scores) {
    const key = liveKey(row.fullname, row.class);
    const list = rowsByStudent.get(key);
    if (list) list.push(row);
    else rowsByStudent.set(key, [row]);
  }

  // Per-student countable summary (same ONE subject rule as every surface).
  const summaries: LiveStudentResult[] = [];
  for (const student of students) {
    const key = liveKey(student.fullname, student.class);
    const rows = rowsByStudent.get(key) || [];
    const countable = countableScores(rows, {
      studentDept: student.department,
      subjectDeptMap,
    });
    if (countable.length === 0) continue; // no real scores → not ranked

    const totalScore = r2(countable.reduce((sum, s) => sum + (Number(s.total) || 0), 0));
    const subjectsTaken = countable.length;
    const subjectsPassed = countable.filter((s) => (Number(s.total) || 0) >= 40).length;
    summaries.push({
      fullname: student.fullname,
      class: student.class,
      subjectsTaken,
      subjectsPassed,
      subjectsFailed: subjectsTaken - subjectsPassed,
      totalScore,
      average: subjectsTaken > 0 ? r2(totalScore / subjectsTaken) : 0,
      classPosition: 0,
      overallPosition: 0,
    });
  }

  // Competition ranking: 1 + number of strictly better averages; equal
  // averages SHARE the rank (1, 1, 3 …) — the same rule the compute API uses.
  const assignRanks = (
    list: LiveStudentResult[],
    field: "classPosition" | "overallPosition"
  ) => {
    list.sort((a, b) => b.average - a.average);
    for (let i = 0; i < list.length; i++) {
      if (i === 0) list[i][field] = 1;
      else if (list[i].average === list[i - 1].average) list[i][field] = list[i - 1][field];
      else list[i][field] = i + 1;
    }
  };

  assignRanks(summaries, "overallPosition");

  const byClass = new Map<string, LiveStudentResult[]>();
  for (const s of summaries) {
    const k = (s.class || "").toLowerCase().trim();
    const list = byClass.get(k);
    if (list) list.push(s);
    else byClass.set(k, [s]);
  }
  for (const list of byClass.values()) assignRanks(list, "classPosition");

  const byKey = new Map<string, LiveStudentResult>();
  for (const s of summaries) byKey.set(liveKey(s.fullname, s.class), s);

  return { overallTotal, classTotals, byKey };
}
