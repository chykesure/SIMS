// src/app/api/cbt/exams/[id]/sittings/import/route.ts
// A39-1 - bulk import of individual exam sittings from the CBT timetable sheet.
//
// Expected file: the school's "Individual CBT Timetable" saved as CSV
// (Excel: Save As -> CSV UTF-8). Columns used:
//   Student | RegNo (optional but recommended) | Class | Date | Start | Finish | Subject
// The Date column holds "Tuesday, 24 November 2026" style values; Start /
// Finish hold "09:30" style values. All times are LAGOS time (UTC+1) and are
// converted to UTC instants on import.
//
// SMART FILTER: the sheet lists EVERY student and EVERY subject. Only rows
// whose Subject matches THIS exam's subject are imported, so the same sheet
// can be uploaded once per exam - each exam picks its own rows. Rows for
// other subjects are counted in skippedOtherSubject.
//
// Student matching: RegNo column first (case/space-insensitive, slashes
// optional), then exact fullname match (disambiguated by the Class column).
// Unmatched rows are reported row-by-row - nothing is guessed.
//
// Access: admin / principal only (same gate as the sittings route).

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, normSubjectKey, jsonError } from "@/lib/cbt";

const BLOCKED_ROLES = ["TEACHER", "CLASS_TEACHER", "SUBJECT_TEACHER", "STAFF", "STUDENT", "PARENT"];
const MAX_ROWS = 5000;

async function readExamId(request: Request, context?: { params: Promise<{ id: string }> }): Promise<string> {
  try {
    if (context?.params) {
      const { id } = await context.params;
      if (id) return id;
    }
  } catch {
    /* fall through to the query-string fallback */
  }
  return new URL(request.url).searchParams.get("examId") || "";
}

/** Quoted-field aware CSV parser (same style as the student importer) - the
 *  Date column contains commas ("Tuesday, 24 November 2026") so naive
 *  splitting on "," would corrupt every row. */
function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        currentCell += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        currentCell += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === ",") {
        currentRow.push(currentCell.trim());
        currentCell = "";
      } else if (char === "\r" && nextChar === "\n") {
        currentRow.push(currentCell.trim());
        currentCell = "";
        if (currentRow.length > 0) rows.push(currentRow);
        currentRow = [];
        i++;
      } else if (char === "\n" || char === "\r") {
        currentRow.push(currentCell.trim());
        currentCell = "";
        if (currentRow.length > 0) rows.push(currentRow);
        currentRow = [];
      } else {
        currentCell += char;
      }
    }
  }

  if (currentCell || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
  }

  return rows;
}

function normHeader(s: string): string {
  return (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normName(s: string): string {
  return (s || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function normRegNo(s: string): string {
  return (s || "").toLowerCase().replace(/\s+/g, "");
}

const MONTHS: Record<string, number> = {
  january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2, april: 3, apr: 3,
  may: 4, june: 5, jun: 5, july: 6, jul: 6, august: 7, aug: 7, september: 8,
  sep: 8, sept: 8, october: 9, oct: 9, november: 10, nov: 10, december: 11, dec: 11,
};

/** Parse "Tuesday, 24 November 2026" | "24 Nov 2026" | "2026-11-24" | "24/11/2026"
 *  Returns { y, m (0-based), d } or null. */
function parseDateCell(raw: string): { y: number; m: number; d: number } | null {
  const s = (raw || "").trim();
  if (!s) return null;

  // ISO first
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return { y: Number(iso[1]), m: Number(iso[2]) - 1, d: Number(iso[3]) };

  // Drop a leading weekday (with or without a comma): "Tuesday, 24 November 2026"
  const withoutWeekday = s.includes(",") ? s.slice(s.indexOf(",") + 1).trim() : s;

  // "24 November 2026" / "24 Nov 2026"
  const dmy = withoutWeekday.match(/^(\d{1,2})\s+([A-Za-z]{3,})\.?\s+(\d{4})$/);
  if (dmy) {
    const m = MONTHS[dmy[2].toLowerCase()];
    if (m !== undefined) return { y: Number(dmy[3]), m, d: Number(dmy[1]) };
  }

  // "24/11/2026" (day first - Nigerian convention)
  const slash = withoutWeekday.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) return { y: Number(slash[3]), m: Number(slash[2]) - 1, d: Number(slash[1]) };

  return null;
}

/** Parse "09:30" | "9:30" | "09:30:00" | "9:30 AM" | "1:00 PM" -> hours/minutes */
function parseTimeCell(raw: string): { h: number; min: number } | null {
  const s = (raw || "").trim().toUpperCase();
  if (!s) return null;
  const t = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/);
  if (!t) return null;
  let h = Number(t[1]);
  const min = Number(t[2]);
  if (t[3] === "PM" && h < 12) h += 12;
  if (t[3] === "AM" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return { h, min };
}

/** Lagos is UTC+1 with no daylight saving - a sheet wall time maps to UTC by
 *  subtracting exactly one hour. */
function lagosToUtc(date: { y: number; m: number; d: number }, time: { h: number; min: number }): Date {
  return new Date(Date.UTC(date.y, date.m, date.d, time.h, time.min, 0) - 60 * 60 * 1000);
}

export async function POST(
  request: Request,
  context?: { params: Promise<{ id: string }> }
) {
  try {
    const examId = await readExamId(request, context);
    const tenantId = getTenantId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);
    if (!examId) return jsonError("Exam ID missing - fully restart the dev server (Ctrl+C, start again) and retry", 400);

    const exam = await db.cbtExam.findFirst({
      where: { id: examId, tenantId },
      select: { id: true, title: true, subject: true, class: true },
    });
    if (!exam) return jsonError("Exam not found", 404);

    const userId = getUserId(request);
    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId }, select: { role: true } }) : null;
    if (!user || BLOCKED_ROLES.includes((user.role || "").toUpperCase())) {
      return jsonError("Only the school admin can import exam sittings.", 403);
    }

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return jsonError("Attach the timetable CSV file");
    if (!file.name.toLowerCase().endsWith(".csv")) {
      return jsonError("Please save the timetable as CSV first (Excel: Save As -> CSV UTF-8), then upload the .csv file");
    }
    const removeMissing = String(form.get("removeMissing") || "").toLowerCase() === "true";

    const rows = parseCSV(await file.text());
    if (rows.length < 2) return jsonError("The file has no data rows (header + at least one sitting row are needed)");

    // --- locate the columns in the header row ---
    const header = rows[0].map(normHeader);
    const colOf = (...names: string[]): number => {
      for (const n of names) {
        const i = header.indexOf(n);
        if (i >= 0) return i;
      }
      return -1;
    };
    const colStudent = colOf("student", "studentname", "name", "fullname");
    const colRegNo = colOf("regno", "regnumber", "registrationnumber", "reg");
    const colClass = colOf("class", "classname");
    const colDate = colOf("date", "examdate");
    const colStart = colOf("start", "starttime", "from");
    const colFinish = colOf("finish", "finishtime", "end", "endtime", "to");
    const colSubject = colOf("subject", "subjectname");

    if (colStudent < 0) return jsonError('Could not find a "Student" column in the header row');
    if (colDate < 0) return jsonError('Could not find a "Date" column in the header row');
    if (colStart < 0) return jsonError('Could not find a "Start" column in the header row');
    if (colFinish < 0) return jsonError('Could not find a "Finish" column in the header row');

    const examSubjectKey = normSubjectKey(exam.subject);
    const examClassKey = normName(exam.class);

    // --- load every student in the school once, build lookup maps ---
    const students = await db.student.findMany({
      where: { tenantId },
      select: { id: true, fullname: true, regNo: true, class: true },
    });
    const byRegNo = new Map<string, (typeof students)[number]>();
    const byRegNoStripped = new Map<string, (typeof students)[number]>();
    const byName = new Map<string, (typeof students)[number][]>();
    for (const st of students) {
      const reg = normRegNo(st.regNo);
      if (reg && !byRegNo.has(reg)) byRegNo.set(reg, st);
      const stripped = reg.replace(/[/\\]/g, "");
      if (stripped && !byRegNoStripped.has(stripped)) byRegNoStripped.set(stripped, st);
      const name = normName(st.fullname);
      const bucket = byName.get(name) || [];
      bucket.push(st);
      byName.set(name, bucket);
    }

    let imported = 0;
    let updatedExisting = 0;
    let skippedOtherSubject = 0;
    let removedMissing = 0;
    const errors: { row: number; student: string; message: string }[] = [];
    const warnings: string[] = [];
    const matchedStudentIds = new Set<string>();

    const dataRows = rows.slice(1);
    if (dataRows.length > MAX_ROWS) {
      return jsonError(`The file has ${dataRows.length} rows - the limit is ${MAX_ROWS}. Split it and import twice.`);
    }

    for (let r = 0; r < dataRows.length; r++) {
      const row = dataRows[r];
      const rowNo = r + 2; // 1-based, header included
      const studentCell = (row[colStudent] || "").trim();
      const dateCell = (row[colDate] || "").trim();
      const startCell = (row[colStart] || "").trim();
      const finishCell = (row[colFinish] || "").trim();
      const subjectCell = colSubject >= 0 ? (row[colSubject] || "").trim() : "";
      const classCell = colClass >= 0 ? (row[colClass] || "").trim() : "";
      const regCell = colRegNo >= 0 ? (row[colRegNo] || "").trim() : "";

      if (!studentCell && !dateCell && !startCell && !finishCell) continue; // blank line

      // Only rows for THIS exam's subject are imported (upload the same full
      // sheet into every exam - each exam picks its own rows).
      if (colSubject >= 0 && subjectCell && normSubjectKey(subjectCell) !== examSubjectKey) {
        skippedOtherSubject++;
        continue;
      }

      const label = regCell || studentCell || "(blank)";

      // --- student matching ---
      let student: (typeof students)[number] | undefined;
      if (regCell) {
        const reg = normRegNo(regCell);
        student = byRegNo.get(reg) || byRegNoStripped.get(reg.replace(/[/\\]/g, ""));
        if (!student) {
          errors.push({ row: rowNo, student: label, message: "No student with that RegNo" });
          continue;
        }
      } else {
        const matches = byName.get(normName(studentCell)) || [];
        if (matches.length === 0) {
          errors.push({ row: rowNo, student: label, message: "No student with that exact name" });
          continue;
        }
        if (matches.length > 1 && classCell) {
          const inClass = matches.filter((m) => normName(m.class) === normName(classCell));
          if (inClass.length === 1) student = inClass[0];
        } else if (matches.length === 1) {
          student = matches[0];
        }
        if (!student) {
          errors.push({ row: rowNo, student: label, message: "Name matches several students - add a RegNo column to the sheet" });
          continue;
        }
      }

      // --- window ---
      const date = parseDateCell(dateCell);
      if (!date) {
        errors.push({ row: rowNo, student: label, message: `Could not read the date "${dateCell}"` });
        continue;
      }
      const start = parseTimeCell(startCell);
      if (!start) {
        errors.push({ row: rowNo, student: label, message: `Could not read the start time "${startCell}"` });
        continue;
      }
      const finish = parseTimeCell(finishCell);
      if (!finish) {
        errors.push({ row: rowNo, student: label, message: `Could not read the finish time "${finishCell}"` });
        continue;
      }
      const startsAt = lagosToUtc(date, start);
      const endsAt = lagosToUtc(date, finish);
      if (!(endsAt > startsAt)) {
        errors.push({ row: rowNo, student: label, message: `Finish (${finishCell}) is not after Start (${startCell})` });
        continue;
      }

      if (classCell && normName(classCell) !== examClassKey) {
        warnings.push(`Row ${rowNo} (${student.fullname}): sheet class "${classCell}" differs from the exam class "${exam.class}" - imported anyway`);
      }

      const existing = await db.cbtExamSitting.findFirst({
        where: { tenantId, examId, studentId: student.id },
        select: { id: true },
      });
      if (existing) {
        await db.cbtExamSitting.update({ where: { id: existing.id }, data: { startsAt, endsAt } });
        updatedExisting++;
      } else {
        await db.cbtExamSitting.create({ data: { tenantId, examId, studentId: student.id, startsAt, endsAt } });
        imported++;
      }
      matchedStudentIds.add(student.id);
    }

    // removeMissing: re-import after correcting the sheet clears sittings for
    // students no longer listed (e.g. they moved to another subject group).
    if (removeMissing) {
      const current = await db.cbtExamSitting.findMany({
        where: { tenantId, examId },
        select: { id: true, studentId: true },
      });
      const stale = current.filter((s) => !matchedStudentIds.has(s.studentId));
      for (const s of stale) {
        await db.cbtExamSitting.delete({ where: { id: s.id } });
        removedMissing++;
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        imported,
        updatedExisting,
        skippedOtherSubject,
        removedMissing,
        errors,
        warnings,
      },
      message:
        `Import finished: ${imported} new sitting(s), ${updatedExisting} updated` +
        (skippedOtherSubject ? `, ${skippedOtherSubject} row(s) for other subjects skipped` : "") +
        (errors.length ? `, ${errors.length} row(s) need attention` : "") +
        (removedMissing ? `, ${removedMissing} old sitting(s) removed` : "") +
        ".",
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to import sittings: ${message}` }, { status: 500 });
  }
}