import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeTermAttendance } from "@/lib/results-shared";

// --- Student attendance summary for the printed report sheet ----------------
// GET ?session=&term=&class=&fullname=   (optional: &studentId=)
//
// Nigerian report cards show "School opened X days - Present Y - Absent Z".
// A42: the whole engine moved to src/lib/results-shared.ts so the printed
// sheet AND the student portal read the exact same figures. Fixes:
//   - the student is matched case/space-insensitively inside the class
//     ("JOHN OJO" vs "John  Ojo" used to silently return zeros), or
//     directly by studentId when the caller has it;
//   - daysOpened (the "122 days school opened" figure) is returned even
//     when the term window or the registers are missing, so the sheet can
//     always show the days-opened line.
// Term window derivation is unchanged: term start = Resumption.openTerm,
// term end = nextTerm / nextTermLabel (exclusive); when only one boundary
// parses the other is inferred (end missing -> count up to today, capped
// at 120 days; start missing -> 91 days before the end). Daily class
// registers (subject = "") are used first; per-subject registers are the
// fallback, de-duplicated per calendar day.

function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

export async function GET(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const { searchParams } = new URL(request.url);
    const session = searchParams.get("session")?.trim() || "";
    const term = searchParams.get("term")?.trim() || "";
    const klass = searchParams.get("class")?.trim() || "";
    const fullname = searchParams.get("fullname")?.trim() || "";
    const studentId = searchParams.get("studentId")?.trim() || "";

    if (!tenantId || !session || !term || !klass || (!fullname && !studentId)) {
      return NextResponse.json(
        { success: false, message: "Session, term, class and fullname (or studentId) are required" },
        { status: 400 }
      );
    }

    const data = await computeTermAttendance({
      tenantId,
      session,
      term,
      klass,
      studentId: studentId || undefined,
      fullname: fullname || undefined,
    });

    return NextResponse.json({ success: true, data });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Failed to load attendance: ${message}` },
      { status: 500 }
    );
  }
}
