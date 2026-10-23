import { NextResponse } from "next/server";
import { db } from "@/lib/db";

// A37-9 - Dev <-> Agent messaging (AGENT PORTAL side).
//
// GET  ?token=... -> the signed-in agent's thread with the Chyksys team,
//      oldest first for chat rendering. Reading marks dev-sent rows as
//      readByAgent (so the dev sees "Seen"). Returns unreadBefore = how
//      many dev messages were unread when the agent opened the section.
// POST { token, body, file? } -> agent sends a message (text and/or an
//      attached PDF/PNG/JPG/WEBP up to 5MB, base64 in file.data).

const MAX_FILE_MB = 5;
const ALLOWED_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
];

async function requireAgent(token: string) {
  if (!token) return null;
  const session = await db.agentSession.findUnique({ where: { token } });
  if (!session) return null;
  if (session.expiresAt.getTime() < Date.now()) {
    await db.agentSession
      .delete({ where: { id: session.id } })
      .catch(() => undefined);
    return null;
  }
  const agent = await db.agent.findUnique({
    where: { id: session.agentId },
    select: { id: true, fullName: true, referralCode: true, status: true },
  });
  return agent;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const token = (searchParams.get("token") || "").trim();
    if (!token) {
      return NextResponse.json(
        { success: false, message: "Token is required" },
        { status: 400 }
      );
    }

    const agent = await requireAgent(token);
    if (!agent) {
      return NextResponse.json(
        { success: false, message: "Session expired - please sign in again" },
        { status: 401 }
      );
    }

    const unreadBefore = await db.agentMessage.count({
      where: { agentId: agent.id, sender: "dev", readByAgent: false },
    });

    const messages = await db.agentMessage.findMany({
      where: { agentId: agent.id },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        sender: true,
        body: true,
        fileName: true,
        fileType: true,
        fileSize: true,
        createdAt: true,
      },
    });

    // Opening Messages = the agent has read everything the dev sent.
    await db.agentMessage.updateMany({
      where: { agentId: agent.id, sender: "dev", readByAgent: false },
      data: { readByAgent: true },
    });

    return NextResponse.json({
      success: true,
      version: "AGENT-PORTAL-MSG-A37",
      data: { unreadBefore, messages },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Failed to load messages: ${message}` },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, message: "Invalid request body" },
        { status: 400 }
      );
    }

    const token = String(body.token || "").trim();
    const agent = await requireAgent(token);
    if (!agent) {
      return NextResponse.json(
        { success: false, message: "Session expired - please sign in again" },
        { status: 401 }
      );
    }

    const text = String(body.body || "").trim();
    const file = body.file as
      | { name?: unknown; type?: unknown; size?: unknown; data?: unknown }
      | undefined
      | null;
    const hasFile =
      !!file &&
      typeof file === "object" &&
      typeof file.data === "string" &&
      file.data.length > 0;

    if (!text && !hasFile) {
      return NextResponse.json(
        { success: false, message: "Type a message or attach a file first" },
        { status: 400 }
      );
    }

    let fileName = "";
    let fileType = "";
    let fileSize = 0;
    let fileData = "";
    if (hasFile) {
      const name = String(file?.name || "attachment");
      const type = String(file?.type || "application/octet-stream");
      const size = Number(file?.size || 0);
      const raw = String(file?.data || "");
      // strip a data: URL prefix if the client sent one
      const base64 = raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw;

      if (!ALLOWED_TYPES.includes(type)) {
        return NextResponse.json(
          { success: false, message: "Only PDF, PNG, JPG or WEBP files are allowed" },
          { status: 400 }
        );
      }
      const approxBytes = Math.floor((base64.length * 3) / 4);
      if (approxBytes > MAX_FILE_MB * 1024 * 1024) {
        return NextResponse.json(
          { success: false, message: `File too large - max ${MAX_FILE_MB}MB` },
          { status: 400 }
        );
      }
      fileName = name.slice(0, 200);
      fileType = type;
      fileSize = size || approxBytes;
      fileData = base64;
    }

    const created = await db.agentMessage.create({
      data: {
        agentId: agent.id,
        sender: "agent",
        body: text.slice(0, 4000),
        fileName,
        fileType,
        fileSize,
        fileData,
        readByDev: false,
        readByAgent: true,
      },
      select: { id: true, createdAt: true },
    });

    return NextResponse.json({
      success: true,
      version: "AGENT-PORTAL-MSG-A37",
      message: "Message sent",
      data: created,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Failed to send message: ${message}` },
      { status: 500 }
    );
  }
}