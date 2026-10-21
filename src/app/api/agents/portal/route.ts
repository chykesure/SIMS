import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { db } from "@/lib/db";

// A37-4b - Agent Portal API.
//
// POST { action: "login" | "claim" | "logout" }
//   login  { email, password }                      -> session token
//   claim  { email, referralCode, password }        -> one-time access setup:
//          agent proves identity with their referral code, then sets the
//          portal password. Only works while passwordHash is still empty.
//   logout { token }                                -> deletes the session
//
// GET ?token=... -> the signed-in agent's own dashboard data:
//   profile (never passwordHash / adminNotes), stats, referred schools,
//   their commission ledger rows.

const SESSION_DAYS = 30;

function toSafeAgent(a: {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  whatsapp: string;
  gender: string;
  state: string;
  lga: string;
  address: string;
  occupation: string;
  photoUrl: string;
  idDocUrl: string;
  referralCode: string;
  status: string;
  declineReason: string;
  approvedAt: Date | null;
  createdAt: Date;
}) {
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
    photoUrl: a.photoUrl,
    idDocUrl: a.idDocUrl,
    referralCode: a.referralCode,
    status: a.status,
    declineReason: a.declineReason,
    approvedAt: a.approvedAt,
    createdAt: a.createdAt,
  };
}

async function createSession(agentId: string) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.agentSession.create({ data: { agentId, token, expiresAt } });
  return token;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const token = String(searchParams.get("token") || "");
    if (!token) {
      return NextResponse.json({ success: false, message: "Token is required" }, { status: 400 });
    }

    const session = await db.agentSession.findUnique({ where: { token } });
    if (!session) {
      return NextResponse.json(
        { success: false, message: "Session expired - please sign in again" },
        { status: 401 }
      );
    }
    if (session.expiresAt.getTime() < Date.now()) {
      await db.agentSession.delete({ where: { id: session.id } }).catch(() => undefined);
      return NextResponse.json(
        { success: false, message: "Session expired - please sign in again" },
        { status: 401 }
      );
    }

    const agent = await db.agent.findUnique({ where: { id: session.agentId } });
    if (!agent) {
      return NextResponse.json({ success: false, message: "Agent not found" }, { status: 404 });
    }

    const [schoolsReferred, approvedSchools, commissions, pendingAgg, paidAgg, schools] =
      await Promise.all([
        db.tenant.count({ where: { referredByAgentId: agent.id } }),
        db.tenant.count({ where: { referredByAgentId: agent.id, status: "approved" } }),
        db.agentCommission.findMany({
          where: { agentId: agent.id },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            schoolName: true,
            amount: true,
            status: true,
            paidAt: true,
            note: true,
            createdAt: true,
          },
        }),
        db.agentCommission.aggregate({
          where: { agentId: agent.id, status: "pending" },
          _sum: { amount: true },
        }),
        db.agentCommission.aggregate({
          where: { agentId: agent.id, status: "paid" },
          _sum: { amount: true },
        }),
        db.tenant.findMany({
          where: { referredByAgentId: agent.id },
          orderBy: { createdAt: "desc" },
          select: { id: true, name: true, status: true, createdAt: true },
        }),
      ]);

    return NextResponse.json({
      success: true,
      version: "AGENT-PORTAL-API-A37",
      data: {
        agent: toSafeAgent(agent),
        stats: {
          schoolsReferred,
          approvedSchools,
          pendingCommission: pendingAgg._sum.amount || 0,
          paidCommission: paidAgg._sum.amount || 0,
        },
        schools,
        commissions,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Failed to load portal data: ${message}` },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const action = String(body.action || "");

    if (action === "logout") {
      const token = String(body.token || "");
      if (token) {
        await db.agentSession.deleteMany({ where: { token } });
      }
      return NextResponse.json({ success: true, message: "Signed out" });
    }

    const email = String(body.email || "").trim();
    if (!email) {
      return NextResponse.json({ success: false, message: "Email is required" }, { status: 400 });
    }

    if (action === "claim") {
      const referralCode = String(body.referralCode || "").trim().toUpperCase();
      const password = String(body.password || "");

      if (!referralCode || !password) {
        return NextResponse.json(
          { success: false, message: "Referral code and new password are required" },
          { status: 400 }
        );
      }
      if (password.length < 6) {
        return NextResponse.json(
          { success: false, message: "Password must be at least 6 characters" },
          { status: 400 }
        );
      }

      const agent = await db.agent.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
      });
      if (!agent) {
        return NextResponse.json(
          { success: false, message: "No agent application found with that email" },
          { status: 404 }
        );
      }
      if (agent.referralCode.toUpperCase() !== referralCode) {
        return NextResponse.json(
          { success: false, message: "Email and referral code do not match our records" },
          { status: 401 }
        );
      }
      if (agent.passwordHash) {
        return NextResponse.json(
          { success: false, message: "Portal access is already set up for this email - use Sign In instead" },
          { status: 409 }
        );
      }

      const passwordHash = await bcrypt.hash(password, 10);
      await db.agent.update({ where: { id: agent.id }, data: { passwordHash } });
      const token = await createSession(agent.id);

      return NextResponse.json({
        success: true,
        message: `Welcome, ${agent.fullName}! Your portal access is ready.`,
        data: { token },
      });
    }

    if (action === "login") {
      const password = String(body.password || "");
      if (!password) {
        return NextResponse.json({ success: false, message: "Password is required" }, { status: 400 });
      }

      const agent = await db.agent.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
      });
      if (!agent || !agent.passwordHash) {
        return NextResponse.json(
          { success: false, message: "Invalid email or password" },
          { status: 401 }
        );
      }

      const ok = await bcrypt.compare(password, agent.passwordHash);
      if (!ok) {
        return NextResponse.json(
          { success: false, message: "Invalid email or password" },
          { status: 401 }
        );
      }

      const token = await createSession(agent.id);
      return NextResponse.json({
        success: true,
        message: `Welcome back, ${agent.fullName}!`,
        data: { token },
      });
    }

    return NextResponse.json(
      { success: false, message: 'Unknown action - use "login", "claim" or "logout"' },
      { status: 400 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Portal request failed: ${message}` },
      { status: 500 }
    );
  }
}