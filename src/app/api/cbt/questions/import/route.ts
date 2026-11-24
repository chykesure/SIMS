// src/app/api/cbt/questions/import/route.ts
// CBT Question Bank - bulk import (CSV-style rows pasted or uploaded)

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole, jsonError } from "@/lib/cbt";

export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) return jsonError("Access denied", 403);

    const body = await request.json();
    const { subject, class: klass, questions } = body as {
      subject?: string;
      class?: string;
      questions?: {
        text?: string;
        type?: string;
        options?: unknown;
        correctIndex?: unknown;
        marks?: unknown;
        modelAnswer?: string;
        explanation?: string;
        passage?: string; // A39-4 - reading passage (comprehension)
      }[];
    };

    if (!subject?.trim()) return jsonError("Subject is required");
    if (!Array.isArray(questions) || questions.length === 0) return jsonError("No questions supplied");
    if (questions.length > 500) return jsonError("Import limit is 500 questions at a time");

    const rows: {
      tenantId: string;
      subject: string;
      class: string;
      type: "MCQ" | "TRUE_FALSE" | "THEORY";
      text: string;
      options: string[];
      correctIndex: number;
      marks: number;
      modelAnswer: string; // A34 - THEORY marking guide
      explanation: string;
      passage: string; // A39-4
      createdBy: string;
    }[] = [];
    const errors: string[] = [];

    questions.forEach((q, i) => {
      const row = i + 1;
      const text = String(q?.text ?? "").trim();
      if (!text) {
        errors.push(`Row ${row}: empty question text`);
        return;
      }

      // A34 - THEORY rows carry a marking guide instead of options
      if (q?.type === "THEORY") {
        const modelAnswer = String(q?.modelAnswer ?? "").trim();
        if (!modelAnswer) {
          errors.push(`Row ${row}: theory question needs a marking guide`);
          return;
        }
        rows.push({
          tenantId,
          subject: subject.trim(),
          class: (klass || "").trim(),
          type: "THEORY",
          text,
          options: [],
          correctIndex: -1,
          marks: Math.max(1, Math.min(100, Number(q?.marks) || 5)),
          modelAnswer,
          explanation: String(q?.explanation ?? "").trim(),
          passage: String(q?.passage ?? "").trim(), // A39-4
          createdBy: userId,
        });
        return;
      }

      const isTF = q?.type === "TRUE_FALSE";
      let options = Array.isArray(q?.options)
        ? q.options.map((o) => String(o ?? "").trim()).filter(Boolean)
        : [];
      let idx = Number(q?.correctIndex);

      if (isTF) {
        options = ["True", "False"];
        idx = idx === 1 ? 1 : 0;
      } else {
        if (options.length < 2) {
          errors.push(`Row ${row}: needs at least 2 options`);
          return;
        }
        if (options.some((o, oi) => options.indexOf(o) !== oi)) {
          errors.push(`Row ${row}: duplicate options`);
          return;
        }
        if (!Number.isInteger(idx) || idx < 0 || idx >= options.length) {
          errors.push(`Row ${row}: invalid correct option`);
          return;
        }
      }

      rows.push({
        tenantId,
        subject: subject.trim(),
        class: (klass || "").trim(),
        type: isTF ? "TRUE_FALSE" : "MCQ",
        text,
        options,
        correctIndex: idx,
        marks: Math.max(1, Math.min(100, Number(q?.marks) || 1)),
        modelAnswer: "",
        explanation: String(q?.explanation ?? "").trim(),
        passage: String(q?.passage ?? "").trim(), // A39-4
        createdBy: userId,
      });
    });

    if (rows.length === 0) {
      return NextResponse.json(
        { success: false, message: `Nothing imported. ${errors.slice(0, 5).join(" | ")}` },
        { status: 400 }
      );
    }

    const result = await db.cbtQuestion.createMany({ data: rows });

    const message = errors.length
      ? `Imported ${result.count} question(s). ${errors.length} row(s) skipped: ${errors.slice(0, 5).join(" | ")}${errors.length > 5 ? "..." : ""}`
      : `Imported ${result.count} question(s) into the bank`;

    return NextResponse.json({
      success: true,
      data: { imported: result.count, skipped: errors.length },
      message,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Import failed: ${message}` }, { status: 500 });
  }
}

// GET - self-check (A21). Open /api/cbt/questions/import in a browser:
// seeing this JSON proves the correct route file is live and POST is registered.
// If you get 405 here instead, the local route file is stale - replace it and restart.
export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      version: "IMPORT-A34",
      accepts: ["MCQ", "TRUE_FALSE", "THEORY (with modelAnswer)", "optional last column: passage"],
      message: "CBT question import endpoint live. Client must POST a JSON body.",
      template: "question,type,A,B,C,D,correct,marks[,passage]",
    },
    { headers: { "cache-control": "no-store" } }
  );
}