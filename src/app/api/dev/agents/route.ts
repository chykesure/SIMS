import { NextResponse } from "next/server";
import { db } from "@/lib/db";

// A37 - Dev dashboard Agents management.
//
// GET    -> every agent application + platform agent stats + per-agent
//           monitoring numbers (schools referred, approved schools,
//           estimated commission).
// PATCH  -> { id, action, ... } with action:
//             approve    (pending/declined/suspended -> approved)
//             decline    (needs declineReason)
//             suspend    (needs reason -> goes into declineReason field)
//             reinstate  (suspended -> approved)
//             update     (edit commissionPerSchool / adminNotes)
// DELETE -> ?id= removes the application entirely (spam cleanup).
//           Referred schools keep their referredByCode text for history.

export async function GET() {
  try {
    const agents = await db.agent.findMany({
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { schools: true } } },
    });

    // Per-agent count of APPROVED schools (active schools bring commission)
    const approvedGroups = await db.tenant.groupBy({
      by: ["referredByAgentId"],
      where: { status: "approved", referredByAgentId: { not: null } },
      _count: { _all: true },
    });
    const approvedMap = new Map<string, number>();
    for (const g of approvedGroups) {
      if (g.referredByAgentId) approvedMap.set(g.referredByAgentId, g._count._all);
    }

    // A37-9 - unread messages each agent has sent (badge on the agents list)
    const unreadGroups = await db.agentMessage.groupBy({
      by: ["agentId"],
      where: { sender: "agent", readByDev: false },
      _count: { _all: true },
    });
    const unreadMap = new Map<string, number>();
    for (const g of unreadGroups) unreadMap.set(g.agentId, g._count._all);

    const agentRows = agents.map((a) => {
      const approvedSchools = approvedMap.get(a.id) || 0;
      return {
        id: a.id,
        fullName: a.fullName,
        email: a.email,
        phone: a.phone,
        whatsapp: a.whatsapp,
        gender: a.gender,
        state: a.state,
        lga: a.lga,
        address: a.address,
        occupation: a.occupation,
        bankName: a.bankName,
        accountNumber: a.accountNumber,
        accountName: a.accountName,
        photoUrl: a.photoUrl,
        idDocUrl: a.idDocUrl,
        referralCode: a.referralCode,
        status: a.status,
        commissionPerSchool: a.commissionPerSchool,
        declineReason: a.declineReason,
        adminNotes: a.adminNotes,
        approvedAt: a.approvedAt,
        createdAt: a.createdAt,
        schoolsReferred: a._count.schools,
        approvedSchools,
        estimatedCommission: approvedSchools * a.commissionPerSchool,
        unreadMessages: unreadMap.get(a.id) || 0,
      };
    });

    const stats = {
      total: agents.length,
      pending: agents.filter((a) => a.status === "pending").length,
      approved: agents.filter((a) => a.status === "approved").length,
      declined: agents.filter((a) => a.status === "declined").length,
      suspended: agents.filter((a) => a.status === "suspended").length,
      totalSchoolsReferred: agents.reduce((sum, a) => sum + a._count.schools, 0),
      totalEstimatedCommission: agentRows.reduce((sum, a) => sum + a.estimatedCommission, 0),
    };

    return NextResponse.json({
      success: true,
      version: "DEV-AGENTS-A37",
      data: { stats, agents: agentRows },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Failed to load agents: ${message}` },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const id = String(body.id || "");
    const action = String(body.action || "");

    if (!id || !action) {
      return NextResponse.json({ success: false, message: "Agent id and action are required" }, { status: 400 });
    }

    const agent = await db.agent.findUnique({ where: { id } });
    if (!agent) {
      return NextResponse.json({ success: false, message: "Agent not found" }, { status: 404 });
    }

    if (action === "approve" || action === "reinstate") {
      const updated = await db.agent.update({
        where: { id },
        data: { status: "approved", approvedAt: new Date(), declineReason: "" },
      });
      return NextResponse.json({
        success: true,
        message: `${updated.fullName} is now an approved agent - their name now shows in the school registration dropdown.`,
        data: { id: updated.id, status: updated.status },
      });
    }

    if (action === "decline" || action === "suspend") {
      const reason = String(body.reason || body.declineReason || "").trim();
      if (!reason) {
        return NextResponse.json(
          { success: false, message: action === "decline" ? "Give a short reason for declining" : "Give a short reason for suspending" },
          { status: 400 }
        );
      }
      const updated = await db.agent.update({
        where: { id },
        data: {
          status: action === "decline" ? "declined" : "suspended",
          declineReason: reason,
        },
      });
      return NextResponse.json({
        success: true,
        message:
          action === "decline"
            ? `${updated.fullName} declined. They can re-apply with the same email later.`
            : `${updated.fullName} suspended - removed from the school registration dropdown and marked not verified.`,
        data: { id: updated.id, status: updated.status },
      });
    }

    if (action === "update") {
      const data: { commissionPerSchool?: number; adminNotes?: string } = {};
      if (body.commissionPerSchool !== undefined) {
        const commission = Number(body.commissionPerSchool);
        if (!Number.isFinite(commission) || commission < 0) {
          return NextResponse.json({ success: false, message: "Commission must be a positive number" }, { status: 400 });
        }
        data.commissionPerSchool = commission;
      }
      if (body.adminNotes !== undefined) {
        data.adminNotes = String(body.adminNotes || "").slice(0, 2000);
      }
      if (Object.keys(data).length === 0) {
        return NextResponse.json({ success: false, message: "Nothing to update" }, { status: 400 });
      }
      const updated = await db.agent.update({ where: { id }, data });
      return NextResponse.json({
        success: true,
        message: `${updated.fullName} updated`,
        data: { id: updated.id, commissionPerSchool: updated.commissionPerSchool, adminNotes: updated.adminNotes },
      });
    }

    return NextResponse.json(
      { success: false, message: `Unknown action "${action}" - use approve, decline, suspend, reinstate or update` },
      { status: 400 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Agent action failed: ${message}` },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id") || "";
    if (!id) {
      return NextResponse.json({ success: false, message: "Agent id is required (?id=)" }, { status: 400 });
    }
    const agent = await db.agent.findUnique({ where: { id } });
    if (!agent) {
      return NextResponse.json({ success: false, message: "Agent not found" }, { status: 404 });
    }
    await db.agent.delete({ where: { id } });
    return NextResponse.json({
      success: true,
      message: `${agent.fullName} deleted. Schools they referred keep their referral code for history.`,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Agent delete failed: ${message}` },
      { status: 500 }
    );
  }
}