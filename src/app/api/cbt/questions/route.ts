// src/app/api/cbt/questions/route.ts
// CBT Question Bank - list & create (teacher/admin)
// A28 - THEORY (essay) questions: no options, marks + modelAnswer marking guide;
// graded manually by the teacher after submission.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole, jsonError } from "@/lib/cbt";

export async function GET(request: Request) {
  try {
    const tenantId = getTenantId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);

    const { searchParams } = new URL(request.url);
    const subject = searchParams.get("subject") || "";
    const klass = searchParams.get("class") || "";
    const type = searchParams.get("type") || "";
    const search = (searchParams.get("search") || "").trim();
    // A35 - exam picker sends classIncludeAny=1: a class filter then also
    // returns questions tagged "any class" (empty class), because those are
    // safe to use in any class's exam. The Question Bank list does not send
    // it and keeps the exact-match behaviour.
    const classIncludeAny = searchParams.get("classIncludeAny") === "1";

    const where: Record<string, unknown> = { tenantId };
    if (subject) where.subject = subject;
    if (klass) where.class = classIncludeAny ? { in: [klass, ""] } : klass;
    if (type === "MCQ" || type === "TRUE_FALSE" || type === "THEORY") where.type = type;
    if (search) where.text = { contains: search };

    const questions = await db.cbtQuestion.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 500,
    });

    // A37-12b - one groupBy instead of four parallel counts. This route used
    // to demand 5 pool connections per page open (findMany + 4 counts in
    // Promise.all), exactly the kind of burst that trips Supabase
    // EMAXCONNSESSION (pool_size 15 in session mode). groupBy returns all
    // four numbers in a single query.
    const typeGroups = await db.cbtQuestion.groupBy({
      by: ["type"],
      _count: { _all: true },
      where: { tenantId },
    });

    let total = 0;
    let mcqCount = 0;
    let tfCount = 0;
    let theoryCount = 0;
    for (const group of typeGroups) {
      const n = group._count._all;
      total += n;
      if (group.type === "MCQ") mcqCount = n;
      else if (group.type === "TRUE_FALSE") tfCount = n;
      else if (group.type === "THEORY") theoryCount = n;
    }

    return NextResponse.json({
      success: true,
      data: { questions, stats: { total, mcqCount, tfCount, theoryCount } },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to fetch questions: ${message}` }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) return jsonError("Access denied", 403);

    const body = await request.json();
    const { subject, class: klass, type, text, options, correctIndex, marks, explanation, image, modelAnswer, passage } = body;

    if (!subject?.trim()) return jsonError("Subject is required");
    if (!text?.trim()) return jsonError("Question text is required");

    const isTheory = type === "THEORY";

    if (isTheory) {
      // A28 - theory: typed answer, graded manually by the teacher
      const question = await db.cbtQuestion.create({
        data: {
          tenantId,
          subject: subject.trim(),
          class: (klass || "").trim(),
          type: "THEORY",
          text: text.trim(),
          options: [],
          correctIndex: 0,
          marks: Math.max(1, Math.min(100, Number(marks) || 1)),
          modelAnswer: (modelAnswer || "").trim(),
          explanation: (explanation || "").trim(),
          image: typeof image === "string" ? image.trim() : "",
          passage: typeof passage === "string" ? passage.trim() : "", // A39-4
          createdBy: userId,
        },
      });
      return NextResponse.json({ success: true, data: question, message: "Theory question added to the bank" });
    }

    if (!Array.isArray(options) || options.length < 2) return jsonError("At least 2 options are required");
    const cleanedOptions = options.map((o: unknown) => String(o ?? "").trim()).filter((o: string) => o.length > 0);
    if (cleanedOptions.length < 2) return jsonError("At least 2 non-empty options are required");
    if (cleanedOptions.some((o: string, i: number) => cleanedOptions.indexOf(o) !== i)) {
      return jsonError("Options must be unique");
    }
    const idx = Number(correctIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= cleanedOptions.length) {
      return jsonError("Select which option is correct");
    }

    const questionType = type === "TRUE_FALSE" ? "TRUE_FALSE" : "MCQ";

    const question = await db.cbtQuestion.create({
      data: {
        tenantId,
        subject: subject.trim(),
        class: (klass || "").trim(),
        type: questionType,
        text: text.trim(),
        options: cleanedOptions,
        correctIndex: idx,
        marks: Math.max(1, Math.min(100, Number(marks) || 1)),
        modelAnswer: "",
        explanation: (explanation || "").trim(),
        image: typeof image === "string" ? image.trim() : "",
        passage: typeof passage === "string" ? passage.trim() : "", // A39-4
        createdBy: userId,
      },
    });

    return NextResponse.json({ success: true, data: question, message: "Question added to the bank" });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to create question: ${message}` }, { status: 500 });
  }
}