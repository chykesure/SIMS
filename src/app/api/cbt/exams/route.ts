// src/app/api/cbt/exams/route.ts
// CBT Exams - list & create (teacher/admin)
//
// A18: This LIST route takes NO route context. It must NEVER destructure an
// `id` from params - a stale copy of the [id] route pasted into this file
// crashes with "Cannot destructure property 'id' of '(intermediate value)'",
// which was the real exams-tab failure. Every response from this file now
// carries an "x-cbt-drop: A18" header - if your error response does not
// include that header, the server is NOT running this file.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole, jsonError, resolveAssessmentTarget, loadAssessmentSettings } from "@/lib/cbt";

console.log(">>> [CBT-PROOF] exams/route.ts - A31 loaded <<<");

const DROP = "A31";

/** Case/spacing-insensitive subject key so "Digital Technology " matches "digital technology" */
function normSubject(s: string): string {
  return (s || "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Stamp every response with the drop version so stale builds are visible */
function tag(res: Response): Response {
  try {
    res.headers.set("x-cbt-drop", DROP);
    res.headers.set("cache-control", "no-store");
  } catch {
    /* headers already sent - ignore */
  }
  return res;
}

/** Validate the assessment type against the school's CA Assessment settings; "" = not linked */
async function validatedAssessmentType(tenantId: string, raw: unknown): Promise<{ value: string } | { error: string }> {
  if (raw === undefined || raw === null || raw === "") return { value: "" };
  const key = String(raw).toUpperCase();
  if (!["CA1", "CA2", "CA3", "EXAM"].includes(key)) {
    return { error: "Invalid assessment type - choose 1st CA, 2nd CA, 3rd CA or Exam" };
  }
  const settings = await loadAssessmentSettings(tenantId);
  const target = resolveAssessmentTarget(key, settings);
  if (!target) {
    return { error: `The selected assessment is not available in your CA Assessment settings` };
  }
  return { value: key };
}

export async function GET(request: Request) {
  try {
    const tenantId = getTenantId(request);
    if (!tenantId) return tag(jsonError("Tenant ID required", 400));

    const { searchParams } = new URL(request.url);
    const session = searchParams.get("session") || "";
    const term = searchParams.get("term") || "";
    const klass = searchParams.get("class") || "";
    const subject = searchParams.get("subject") || "";
    const status = searchParams.get("status") || "";

    const where: Record<string, unknown> = { tenantId };
    if (session) where.session = session;
    if (term) where.term = term;
    if (klass) where.class = klass;
    if (subject) where.subject = subject;
    if (["DRAFT", "PUBLISHED", "CLOSED"].includes(status)) where.status = status;

    const exams = await db.cbtExam.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        _count: { select: { questions: true, attempts: true } },
      },
    });

    // A26 - subject scoping: TEACHER accounts only see exams for the subjects
    // they teach (Teacher.subject, comma-separated). Admin / principal / staff
    // roles keep the full list. Matching is case/spacing-insensitive.
    let filterNote = "";
    const userId = getUserId(request);
    const requester = userId
      ? await db.user.findFirst({ where: { id: userId, tenantId }, select: { role: true, teacherId: true } })
      : null;
    if (requester && (requester.role || "").toUpperCase() === "TEACHER") {
      const teacher = requester.teacherId
        ? await db.teacher.findFirst({ where: { id: requester.teacherId, tenantId }, select: { subject: true } })
        : null;
      const mySubjects = (teacher?.subject || "")
        .split(/[,;\n]+/)
        .map((s) => normSubject(s))
        .filter(Boolean);
      if (mySubjects.length > 0) {
        const mine = new Set(mySubjects);
        const scoped = exams.filter((e) => mine.has(normSubject(e.subject)));
        if (scoped.length !== exams.length) {
          filterNote = `Showing only exams for your subjects: ${mySubjects.join(", ")}`;
        }
        return tag(NextResponse.json({ success: true, data: scoped, filterNote, scopedSubjects: mySubjects }));
      }
      filterNote = "No subjects are set on your teacher profile - ask the admin to add the subjects you teach (Teachers -> Edit -> Subject).";
      return tag(NextResponse.json({ success: true, data: [], filterNote, scopedSubjects: [] }));
    }

    return tag(NextResponse.json({ success: true, data: exams }));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return tag(NextResponse.json({ success: false, message: `Failed to fetch exams: ${message}` }, { status: 500 }));
  }
}

export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return tag(jsonError("Tenant ID required", 400));

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) return tag(jsonError("Access denied", 403));

    const body = await request.json();
    const {
      title, description, subject, class: klass, session, term,
      durationMinutes, questionCount, shuffleQuestions, shuffleOptions,
      attemptsAllowed, startsAt, endsAt, questionIds, status, assessmentType,
      showResultToStudent, theoryMode,
    } = body;

    // A31 - Theory Paper Mode: "typed" (default) | "on_paper". Unknown values
    // silently fall back to "typed" so old clients can never corrupt the flag.
    const safeTheoryMode = theoryMode === "on_paper" ? "on_paper" : "typed";

    if (!title?.trim()) return tag(jsonError("Exam title is required"));
    if (!subject?.trim()) return tag(jsonError("Subject is required"));
    if (!klass?.trim()) return tag(jsonError("Class is required"));
    if (!session?.trim()) return tag(jsonError("Academic session is required"));
    if (!term?.trim()) return tag(jsonError("Term is required"));

    const assessment = await validatedAssessmentType(tenantId, assessmentType);
    if ("error" in assessment) return tag(jsonError(assessment.error));

    const duration = Number(durationMinutes);
    if (!Number.isInteger(duration) || duration < 1 || duration > 300) {
      return tag(jsonError("Duration must be between 1 and 300 minutes"));
    }

    if (!Array.isArray(questionIds) || questionIds.length < 1) {
      return tag(jsonError("Select at least one question for this exam"));
    }

    const start = startsAt ? new Date(startsAt) : null;
    const end = endsAt ? new Date(endsAt) : null;
    if (!start || isNaN(start.getTime())) return tag(jsonError("Valid start date/time is required"));
    if (!end || isNaN(end.getTime())) return tag(jsonError("Valid end date/time is required"));
    if (end <= start) return tag(jsonError("End date must be after the start date"));

    const questions = await db.cbtQuestion.findMany({
      where: { tenantId, id: { in: questionIds } },
      select: { id: true },
    });
    if (questions.length < 1) return tag(jsonError("Selected questions could not be found"));

    const qCount = Math.max(0, Number(questionCount) || 0); // 0 = all
    if (qCount > 0 && qCount > questions.length) {
      return tag(jsonError(`Questions per student (${qCount}) cannot exceed the selected question pool (${questions.length})`));
    }

    const attempts = Math.max(1, Math.min(10, Number(attemptsAllowed) || 1));
    const examStatus = status === "PUBLISHED" ? "PUBLISHED" : "DRAFT";

    const exam = await db.cbtExam.create({
      data: {
        tenantId,
        title: title.trim(),
        description: (description || "").trim(),
        subject: subject.trim(),
        class: klass.trim(),
        session: session.trim(),
        term: term.trim(),
        durationMinutes: duration,
        questionCount: qCount,
        shuffleQuestions: !!shuffleQuestions,
        shuffleOptions: !!shuffleOptions,
        attemptsAllowed: attempts,
        startsAt: start,
        endsAt: end,
        status: examStatus,
        assessmentType: assessment.value,
        showResultToStudent: !!showResultToStudent,
        theoryMode: safeTheoryMode,
        createdBy: userId,
        createdByName: user.username || user.email || "Staff",
        questions: {
          create: questions.map((q, i) => ({
            tenantId,
            questionId: q.id,
            order: i,
          })),
        },
      },
      include: { _count: { select: { questions: true, attempts: true } } },
    });

    return tag(NextResponse.json({
      success: true,
      data: exam,
      message: examStatus === "PUBLISHED" ? "Exam created and published" : "Exam saved as draft",
    }));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return tag(NextResponse.json({ success: false, message: `Failed to create exam: ${message}` }, { status: 500 }));
  }
}