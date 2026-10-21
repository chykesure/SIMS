import { NextResponse } from "next/server";
import { db } from "@/lib/db";

// A37 - PUBLIC file upload for agent applications (passport photo, valid ID).
// Agents are not logged in, so these files live in their own AgentFile table,
// separate from tenant files. Limits: 5 MB max, images and PDF only.

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
];

export async function GET() {
  return NextResponse.json({
    ok: true,
    version: "AGENT-FILES-A37",
    endpoint: "POST /api/agent-files (FormData: file)",
    limits: "5 MB max, JPG/PNG/WebP/GIF/PDF only",
  });
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, message: "No file received" },
        { status: 400 }
      );
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { success: false, message: "File is too large - keep it under 5 MB" },
        { status: 400 }
      );
    }
    const mime = (file.type || "").toLowerCase();
    if (!ALLOWED.includes(mime)) {
      return NextResponse.json(
        {
          success: false,
          message: "Only JPG, PNG, WebP, GIF or PDF files are allowed",
        },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const saved = await db.agentFile.create({
      data: {
        name: file.name || "upload",
        type: mime,
        size: file.size,
        data: buffer.toString("base64"),
      },
    });

    return NextResponse.json({
      success: true,
      url: `/api/agent-files/${saved.id}`,
      name: saved.name,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Upload failed: ${message}` },
      { status: 500 }
    );
  }
}