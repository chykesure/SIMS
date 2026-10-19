// src/app/api/scheme-of-work/route.ts
// A30-B2 — user-defined Scheme of Work CRUD.
// The school (admin or teacher) enters topics + content per subject/class/week.
// The CBT AI question generator (/api/cbt/questions/generate) reads these
// entries as the AUTHORITATIVE syllabus and calibrates difficulty to the class.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole } from "@/lib/cbt";

const SCHEME_VERSION = "SCHEME-A30-B2";
const MAX_ROWS = 2000;

function shapeRow(r: {
  id: string;
  subject: string;
  class: string;
  term: string;
  week: string;
  topic: string;
  content: string;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: r.id,
    subject: r.subject,
    class: r.class,
    term: r.term,
    week: r.week,
    topic: r.topic,
    content: r.content,
    createdByName: r.createdByName,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

// ─── Self-check: open /api/scheme-of-work with OPTIONS in a browser ─────────
export async function OPTIONS() {
  return NextResponse.json(
    {
      ok: true,
      version: SCHEME_VERSION,
      message: "Scheme of Work endpoint live. Staff must GET/POST/PUT/DELETE with tenant + user headers.",
    },
    { headers: { "cache-control": "no-store" } }
  );
}

export async function GET(request: Request) {
  try {
    const tenantId = getTenantId(request);
    if (!tenantId) {
      return NextResponse.json({ success: false, message: "Tenant ID required" }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const subject = (searchParams.get("subject") || "").trim();
    const klass = (searchParams.get("class") || "").trim();
    const term = (searchParams.get("term") || "").trim();
    const q = (searchParams.get("q") || "").trim();

    const where: Record<string, unknown> = { tenantId };
    if (subject) where.subject = subject;
    if (klass) where.class = klass;
    if (term) where.term = term;
    if (q) {
      where.OR = [
        { topic: { contains: q } },
        { content: { contains: q } },
      ];
    }

    const rows = await db.schemeOfWork.findMany({
      where,
      orderBy: [{ class: "asc" }, { subject: "asc" }, { term: "asc" }, { createdAt: "asc" }],
      take: MAX_ROWS,
    });

    return NextResponse.json(
      {
        success: true,
        version: SCHEME_VERSION,
        data: rows.map(shapeRow),
      },
      { headers: { "cache-control": "no-store", "x-sims-batch": "A30-B2" } }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to fetch scheme of work: ${message}` }, { status: 500 });
  }
}

function validateBody(body: Record<string, unknown>): { ok: true; values: { subject: string; class: string; term: string; week: string; topic: string; content: string } } | { ok: false; message: string } {
  const subject = String(body?.subject ?? "").trim();
  const klass = String(body?.class ?? "").trim();
  const term = String(body?.term ?? "").trim();
  const week = String(body?.week ?? "").trim();
  const topic = String(body?.topic ?? "").trim();
  const content = String(body?.content ?? "").trim();

  if (!subject) return { ok: false, message: "Subject is required" };
  if (!klass) return { ok: false, message: "Class is required" };
  if (!topic) return { ok: false, message: "Topic is required" };
  if (topic.length > 300) return { ok: false, message: "Topic is too long (max 300 characters)" };
  if (content.length > 5000) return { ok: false, message: "Content is too long (max 5000 characters)" };
  if (week && !/^\d{1,2}$/.test(week)) return { ok: false, message: "Week must be a number (e.g. 1 - 13), or leave it empty" };

  return { ok: true, values: { subject, class: klass, term, week, topic, content } };
}

export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return NextResponse.json({ success: false, message: "Tenant ID required" }, { status: 400 });

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) {
      return NextResponse.json({ success: false, message: "Access denied — only school staff can edit the scheme of work" }, { status: 403 });
    }

    const body = await request.json();
    const check = validateBody(body);
    if (!check.ok) return NextResponse.json({ success: false, message: check.message }, { status: 400 });
    const v = check.values;

    const row = await db.schemeOfWork.create({
      data: {
        tenantId,
        subject: v.subject,
        class: v.class,
        term: v.term,
        week: v.week,
        topic: v.topic,
        content: v.content,
        createdById: userId,
        createdByName: user.username || user.email || "Staff",
      },
    });

    return NextResponse.json({ success: true, data: shapeRow(row), message: "Scheme of Work entry added" }, { status: 201 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to create entry: ${message}` }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return NextResponse.json({ success: false, message: "Tenant ID required" }, { status: 400 });

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) {
      return NextResponse.json({ success: false, message: "Access denied — only school staff can edit the scheme of work" }, { status: 403 });
    }

    const body = await request.json();
    const id = String(body?.id ?? "").trim();
    if (!id) return NextResponse.json({ success: false, message: "Entry id is required" }, { status: 400 });

    const existing = await db.schemeOfWork.findFirst({ where: { id, tenantId } });
    if (!existing) return NextResponse.json({ success: false, message: "Entry not found" }, { status: 404 });

    const check = validateBody({ ...existing, ...body });
    if (!check.ok) return NextResponse.json({ success: false, message: check.message }, { status: 400 });
    const v = check.values;

    const row = await db.schemeOfWork.update({
      where: { id },
      data: {
        subject: v.subject,
        class: v.class,
        term: v.term,
        week: v.week,
        topic: v.topic,
        content: v.content,
      },
    });

    return NextResponse.json({ success: true, data: shapeRow(row), message: "Scheme of Work entry updated" });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to update entry: ${message}` }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return NextResponse.json({ success: false, message: "Tenant ID required" }, { status: 400 });

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) {
      return NextResponse.json({ success: false, message: "Access denied — only school staff can edit the scheme of work" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const id = (searchParams.get("id") || "").trim();
    if (!id) return NextResponse.json({ success: false, message: "Entry id is required" }, { status: 400 });

    const existing = await db.schemeOfWork.findFirst({ where: { id, tenantId } });
    if (!existing) return NextResponse.json({ success: false, message: "Entry not found" }, { status: 404 });

    await db.schemeOfWork.delete({ where: { id } });
    return NextResponse.json({ success: true, message: "Scheme of Work entry deleted" });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Failed to delete entry: ${message}` }, { status: 500 });
  }
}