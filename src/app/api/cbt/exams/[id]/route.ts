// src/app/api/cbt/exams/[id]/route.ts
// CBT Exam - detail, update (incl. publish/unpublish), delete
//
// A17: context-proof ID resolution + version tracing. If the framework ever
// fails to pass the { params } route context, the exam ID is read straight
// from the request URL instead. EVERY response from this file now carries an
// "x-cbt-drop" header - if your error toast/refresh does not come with
// that header, the server you are talking to is NOT running this file.
// A27: detail GET also returns the school name (tenant.name) and question
// explanations - the printable review paper needs both.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole, jsonError, resolveAssessmentTarget, loadAssessmentSettings } from "@/lib/cbt";

console.log(">>> [CBT-PROOF] exams/[id]/route.ts - A31 loaded <<<");

const DROP = "A31";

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

type ExamRouteContext = { params: Promise<{ id: string }> };

/** Fallback: extract the exam ID directly from the URL path (/api/cbt/exams/<id>) */
function examIdFromUrl(request: Request): string {
  try {
    const parts = new URL(request.url).pathname.split("/").filter(Boolean);
    const idx = parts.indexOf("exams");
    const candidate = idx >= 0 ? parts[idx + 1] : undefined;
    return candidate ? decodeURIComponent(candidate) : "";
  } catch {
    return "";
  }
}

/** Defensive ID read - route context first, URL fallback second, never crashes */
async function readExamId(request: Request, context: ExamRouteContext | undefined): Promise<{ id: string } | { error: Response }> {
  const params = context?.params;
  if (params) {
    const { id } = await params;
    if (id && id.trim()) return { id };
  }
  const fromUrl = examIdFromUrl(request);
  if (fromUrl) {
    console.warn("[CBT] route context missing - recovered exam ID from URL:", fromUrl);
    return { id: fromUrl };
  }
  console.warn("[CBT] /api/cbt/exams/[id] - no route context AND no ID in URL (context =", context, "). Fully restart the dev server.");
  return { error: jsonError("Exam ID missing - fully restart the dev server (Ctrl+C, start again) and retry", 400) };
}

/** Figures out WHY (id, tenantId) matched nothing, so the 404 actually helps */
async function diagnoseMissingExam(id: string, tenantId: string): Promise<string> {
  const anyById = await db.cbtExam.findUnique({ where: { id } });
  if (!anyById) {
    return (
      `Exam ${id} does not exist in the connected database. It was either deleted, ` +
      `the database was reset (prisma db push / migrate reset with data loss), or the app is ` +
      `now connected to a different DATABASE_URL than when the exam was created.`
    );
  }
  return (
    `Exam "${anyById.title}" (${anyById.createdAt.toISOString()}) exists but belongs to a ` +
    `DIFFERENT school workspace - exam tenantId: ${anyById.tenantId}; your session sends ` +
    `tenantId: ${tenantId || "(empty)"}. Log in with the account that created the exam, or ` +
    `refresh the page / re-login to reload your session.`
  );
}

/** Exact-tenant lookup with a diagnostic reason on miss */
async function findOwnedExam(id: string, tenantId: string) {
  const exam = await db.cbtExam.findFirst({
    where: { id, tenantId },
    include: { _count: { select: { attempts: true } } },
  });
  if (exam) return { exam, why: "" };
  return { exam: null, why: await diagnoseMissingExam(id, tenantId) };
}

function notFoundResponse(why: string) {
  console.warn(`[CBT] Exam 404 -> ${why}`);
  return NextResponse.json(
    {
      success: false,
      message: "Exam not found - refresh the page; it may have been deleted, or it belongs to a different school workspace",
      diagnostic: why,
    },
    { status: 404 }
  );
}

export async function GET(
  request: Request,
  context?: ExamRouteContext
) {
  try {
    const resolved = await readExamId(request, context);
    if ("error" in resolved) return tag(resolved.error);
    const { id } = resolved;
    const tenantId = getTenantId(request);
    if (!tenantId) return tag(jsonError("Tenant ID required", 400));

    const exam = await db.cbtExam.findFirst({
      where: { id, tenantId },
      include: {
        questions: {
          orderBy: { order: "asc" },
          include: {
            question: {
              select: { id: true, text: true, type: true, options: true, marks: true, correctIndex: true, subject: true, class: true, image: true, explanation: true, passage: true }, // A39-4 passage
            },
          },
        },
        _count: { select: { attempts: true } },
        tenant: { select: { name: true } },
      },
    });
    if (!exam) return tag(notFoundResponse(await diagnoseMissingExam(id, tenantId)));

    return tag(NextResponse.json({ success: true, data: exam }));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return tag(NextResponse.json({ success: false, message: `Failed to fetch exam: ${message}` }, { status: 500 }));
  }
}

export async function PUT(
  request: Request,
  context?: ExamRouteContext
) {
  try {
    const resolved = await readExamId(request, context);
    if ("error" in resolved) return tag(resolved.error);
    const { id } = resolved;
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return tag(jsonError("Tenant ID required", 400));

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) return tag(jsonError("Access denied", 403));

    const { exam, why } = await findOwnedExam(id, tenantId);
    if (!exam) return tag(notFoundResponse(why));

    const body = await request.json();
    const { title, description, subject, class: klass, session, term, durationMinutes, questionCount, shuffleQuestions, shuffleOptions, attemptsAllowed, startsAt, endsAt, questionIds, status, assessmentType, showResultToStudent, theoryMode, releaseMode } = body;

    const data: Record<string, unknown> = {};

    // --- Status-only toggle (publish / unpublish / close) ---
    if (status !== undefined && (status === "DRAFT" || status === "PUBLISHED" || status === "CLOSED")) {
      if (status === "PUBLISHED" && exam.status === "DRAFT") {
        const count = await db.cbtExamQuestion.count({ where: { examId: id } });
        if (count === 0) return jsonError("Add at least one question before publishing");
      }
      data.status = status;
    }

    // --- Settings-only edit - ALWAYS allowed, even after submissions ---
    // Admins can retune the attempts limit or flip result visibility at any
    // point (e.g. give a student a second chance mid-exam window).
    if (title === undefined && (attemptsAllowed !== undefined || showResultToStudent !== undefined || releaseMode !== undefined)) {
      if (attemptsAllowed !== undefined) {
        const n = Number(attemptsAllowed);
        if (!Number.isInteger(n) || n < 1 || n > 10) {
          return jsonError("Attempts allowed must be a whole number between 1 and 10");
        }
        data.attemptsAllowed = n;
      }
      if (showResultToStudent !== undefined) {
        data.showResultToStudent = !!showResultToStudent;
      }
      // A39-1 - release mode toggle from the Individual Release dialog (works
      // even after submissions exist, same as the other settings-only edits).
      if (releaseMode !== undefined) {
        data.releaseMode = releaseMode === "INDIVIDUAL" ? "INDIVIDUAL" : "CLASS";
      }
    }

    // --- Full field edit ---
    if (title !== undefined) {
      if (exam._count.attempts > 0) {
        return jsonError("This exam already has submissions - only status can be changed", 409);
      }
      if (!title?.trim()) return jsonError("Exam title is required");
      if (!subject?.trim()) return jsonError("Subject is required");
      if (!klass?.trim()) return jsonError("Class is required");
      if (!session?.trim()) return jsonError("Academic session is required");
      if (!term?.trim()) return jsonError("Term is required");
      const duration = Number(durationMinutes);
      if (!Number.isInteger(duration) || duration < 1 || duration > 300) {
        return jsonError("Duration must be between 1 and 300 minutes");
      }

      let ids = Array.isArray(questionIds) ? questionIds : null;
      if (!ids || ids.length < 1) {
        const links = await db.cbtExamQuestion.findMany({ where: { examId: id }, orderBy: { order: "asc" }, select: { questionId: true } });
        ids = links.map((l) => l.questionId);
        if (ids.length < 1) return jsonError("Select at least one question for this exam");
      }
      const questions = await db.cbtQuestion.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true } });
      if (questions.length < 1) return jsonError("Selected questions could not be found");

      const qCount = Math.max(0, Number(questionCount) || 0);
      if (qCount > 0 && qCount > questions.length) {
        return jsonError(`Questions per student (${qCount}) cannot exceed the selected question pool (${questions.length})`);
      }

      const start = startsAt ? new Date(startsAt) : null;
      const end = endsAt ? new Date(endsAt) : null;
      if (!start || isNaN(start.getTime())) return jsonError("Valid start date/time is required");
      if (!end || isNaN(end.getTime())) return jsonError("Valid end date/time is required");
      if (end <= start) return jsonError("End date must be after the start date");

      Object.assign(data, {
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
        attemptsAllowed: Math.max(1, Math.min(10, Number(attemptsAllowed) || 1)),
        showResultToStudent: !!showResultToStudent,
        startsAt: start,
        endsAt: end,
      });

      // A31 - Theory Paper Mode (full edit only - locked once submissions exist,
      // same as every other exam field, so saved papers keep their meaning)
      if (theoryMode !== undefined) {
        data.theoryMode = theoryMode === "on_paper" ? "on_paper" : "typed";
      }

      // Assessment type (score destination in results)
      if (assessmentType !== undefined) {
        const raw = String(assessmentType || "").toUpperCase();
        if (raw === "") {
          data.assessmentType = "";
        } else if (!["CA1", "CA2", "CA3", "EXAM"].includes(raw)) {
          return jsonError("Invalid assessment type - choose 1st CA, 2nd CA, 3rd CA or Exam");
        } else {
          const settings = await loadAssessmentSettings(tenantId);
          const target = resolveAssessmentTarget(raw, settings);
          if (!target) return jsonError("The selected assessment is not available in your CA Assessment settings");
          data.assessmentType = raw;
        }
      }

      // Replace question links
      await db.$transaction([
        db.cbtExamQuestion.deleteMany({ where: { examId: id } }),
        ...questions.map((q, i) =>
          db.cbtExamQuestion.create({ data: { tenantId, examId: id, questionId: q.id, order: i } })
        ),
      ]);
    }

    const updated = await db.cbtExam.update({
      where: { id },
      data,
      include: { _count: { select: { questions: true, attempts: true } } },
    });

    return tag(NextResponse.json({ success: true, data: updated, message: "Exam updated" }));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return tag(NextResponse.json({ success: false, message: `Failed to update exam: ${message}` }, { status: 500 }));
  }
}

export async function DELETE(
  request: Request,
  context?: ExamRouteContext
) {
  try {
    const resolved = await readExamId(request, context);
    if ("error" in resolved) return tag(resolved.error);
    const { id } = resolved;
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return tag(jsonError("Tenant ID required", 400));

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) return tag(jsonError("Access denied", 403));

    const { exam, why } = await findOwnedExam(id, tenantId);
    if (!exam) return tag(notFoundResponse(why));

    // Cascade: answers -> attempts -> examQuestions -> exam
    await db.$transaction([
      db.cbtAnswer.deleteMany({ where: { attempt: { examId: id } } }),
      db.cbtAttempt.deleteMany({ where: { examId: id } }),
      db.cbtExamQuestion.deleteMany({ where: { examId: id } }),
      db.cbtExam.delete({ where: { id } }),
    ]);

    return tag(NextResponse.json({ success: true, message: "Exam and all its submissions deleted" }));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return tag(NextResponse.json({ success: false, message: `Failed to delete exam: ${message}` }, { status: 500 }));
  }
}