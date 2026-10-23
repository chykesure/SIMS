import { NextResponse } from "next/server";
import { db } from "@/lib/db";

// A37-9 - Dev <-> Agent messaging (DEV side).
//
// GET  ?agentId=... -> the full thread with that agent, oldest first for
//      chat rendering. Reading the thread marks the agent's rows as
//      readByDev (powers the unread badge in the agents list). Attachments
//      are never inlined here - download via /api/agent-messages/file?id=.
// POST { agentId, body, file? } -> send the agent a message. body is the
//      text; file is optional { name, type, size, data } where data is
//      base64 (a data: URL prefix is stripped automatically).

const MAX_FILE_MB = 5;
const ALLOWED_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
];

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const agentId = (searchParams.get("agentId") || "").trim();
    if (!agentId) {
      return NextResponse.json(
        { success: false, message: "agentId is required" },
        { status: 400 }
      );
    }

    const agent = await db.agent.findUnique({
      where: { id: agentId },
      select: { id: true, fullName: true, referralCode: true, status: true },
    });
    if (!agent) {
      return NextResponse.json(
        { success: false, message: "Agent not found" },
        { status: 404 }
      );
    }

    const unreadBefore = await db.agentMessage.count({
      where: { agentId, sender: "agent", readByDev: false },
    });

    const messages = await db.agentMessage.findMany({
      where: { agentId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        sender: true,
        body: true,
        fileName: true,
        fileType: true,
        fileSize: true,
        readByDev: true,
        readByAgent: true,
        createdAt: true,
      },
    });

    // Opening the thread = the dev has read everything the agent sent.
    await db.agentMessage.updateMany({
      where: { agentId, sender: "agent", readByDev: false },
      data: { readByDev: true },
    });

    return NextResponse.json({
      success: true,
      version: "DEV-AGENT-MSG-A37",
      data: { agent, unreadBefore, messages },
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

    const agentId = String(body.agentId || "").trim();
    const text = String(body.body || "").trim();
    if (!agentId) {
      return NextResponse.json(
        { success: false, message: "agentId is required" },
        { status: 400 }
      );
    }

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

    const agent = await db.agent.findUnique({
      where: { id: agentId },
      select: { id: true },
    });
    if (!agent) {
      return NextResponse.json(
        { success: false, message: "Agent not found" },
        { status: 404 }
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
        agentId,
        sender: "dev",
        body: text.slice(0, 4000),
        fileName,
        fileType,
        fileSize,
        fileData,
        readByDev: true,
        readByAgent: false,
      },
      select: { id: true, createdAt: true },
    });

    return NextResponse.json({
      success: true,
      version: "DEV-AGENT-MSG-A37",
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