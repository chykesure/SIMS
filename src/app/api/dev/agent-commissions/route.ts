import { NextResponse } from "next/server";
import { db } from "@/lib/db";

// A37-4 - Commission ledger for the dev dashboard.
//
// GET    -> every commission row (with agent bank details for payout) +
//           payout stats (pending total, paid total, paid this month).
// PATCH  -> { id, action: "mark_paid" | "mark_pending", note? }
//           mark_paid     -> status = paid, paidAt = now, optional transfer note
//           mark_pending  -> undo a wrong mark-paid click
// POST   -> { action: "sync" } back-fills ledger rows for schools that were
//           approved BEFORE this feature existed. Idempotent - safe to click
//           as often as you like.

export async function GET() {
  try {
    const rows = await db.agentCommission.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        agent: {
          select: {
            fullName: true,
            referralCode: true,
            bankName: true,
            accountNumber: true,
            accountName: true,
            status: true,
          },
        },
      },
    });

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    const stats = {
      pendingCount: rows.filter((r) => r.status === "pending").length,
      pendingTotal: rows
        .filter((r) => r.status === "pending")
        .reduce((s, r) => s + r.amount, 0),
      paidCount: rows.filter((r) => r.status === "paid").length,
      paidTotal: rows
        .filter((r) => r.status === "paid")
        .reduce((s, r) => s + r.amount, 0),
      paidThisMonth: rows
        .filter((r) => r.status === "paid" && r.paidAt && new Date(r.paidAt).getTime() >= monthStart)
        .reduce((s, r) => s + r.amount, 0),
      total: rows.length,
    };

    return NextResponse.json({
      success: true,
      version: "DEV-AGENT-COMMISSIONS-A37",
      data: { stats, commissions: rows },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Failed to load commissions: ${message}` },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const id = String(body.id || "");
    const action = String(body.action || "");
    const note = String(body.note || "").trim();

    if (!id || !action) {
      return NextResponse.json(
        { success: false, message: "Commission id and action are required" },
        { status: 400 }
      );
    }

    const row = await db.agentCommission.findUnique({
      where: { id },
      include: { agent: { select: { fullName: true } } },
    });
    if (!row) {
      return NextResponse.json({ success: false, message: "Commission row not found" }, { status: 404 });
    }

    if (action === "mark_paid") {
      const updated = await db.agentCommission.update({
        where: { id },
        data: { status: "paid", paidAt: new Date(), note: note || row.note },
      });
      return NextResponse.json({
        success: true,
        message: `Marked paid - ${row.agent.fullName} / ${row.schoolName}`,
        data: { id: updated.id, status: updated.status },
      });
    }

    if (action === "mark_pending") {
      const updated = await db.agentCommission.update({
        where: { id },
        data: { status: "pending", paidAt: null },
      });
      return NextResponse.json({
        success: true,
        message: `Moved back to pending - ${row.schoolName}`,
        data: { id: updated.id, status: updated.status },
      });
    }

    return NextResponse.json(
      { success: false, message: `Unknown action "${action}" - use mark_paid or mark_pending` },
      { status: 400 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Commission action failed: ${message}` },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const action = String((body as Record<string, unknown>).action || "");

    if (action !== "sync") {
      return NextResponse.json(
        { success: false, message: 'Unknown action - use { "action": "sync" }' },
        { status: 400 }
      );
    }

    // Every approved school that came through an agent referral.
    const approved = await db.tenant.findMany({
      where: { status: "approved", referredByAgentId: { not: null } },
      select: { id: true, name: true, referredByAgentId: true },
    });

    let created = 0;
    for (const t of approved) {
      if (!t.referredByAgentId) continue;
      const agent = await db.agent.findUnique({ where: { id: t.referredByAgentId } });
      if (!agent) continue;
      const exists = await db.agentCommission.findUnique({
        where: { agentId_tenantId: { agentId: agent.id, tenantId: t.id } },
      });
      if (exists) continue;
      await db.agentCommission.create({
        data: {
          agentId: agent.id,
          tenantId: t.id,
          schoolName: t.name,
          amount: agent.commissionPerSchool,
        },
      });
      created++;
    }

    return NextResponse.json({
      success: true,
      message: `Ledger synced - ${created} new commission row(s) created from ${approved.length} approved referred school(s)`,
      data: { created, scanned: approved.length },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Ledger sync failed: ${message}` },
      { status: 500 }
    );
  }
}