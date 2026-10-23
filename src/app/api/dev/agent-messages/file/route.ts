import { NextResponse } from "next/server";
import { db } from "@/lib/db";

// A37-9 - Attachment download for dev<->agent messages.
//
// GET ?id=<messageId>&token=<agentToken optional>
//
// With a valid agent token: the message must belong to that agent, so an
// agent can only ever download files inside their own thread.
// Without a token: dev-dashboard access (same convention as the other
// /api/dev routes, which are only reachable from the dev dashboard).

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = (searchParams.get("id") || "").trim();
    const token = (searchParams.get("token") || "").trim();
    if (!id) {
      return NextResponse.json(
        { success: false, message: "id is required" },
        { status: 400 }
      );
    }

    const msg = await db.agentMessage.findUnique({ where: { id } });
    if (!msg || !msg.fileData) {
      return NextResponse.json(
        { success: false, message: "File not found" },
        { status: 404 }
      );
    }

    if (token) {
      const session = await db.agentSession.findUnique({ where: { token } });
      if (
        !session ||
        session.expiresAt.getTime() < Date.now() ||
        session.agentId !== msg.agentId
      ) {
        return NextResponse.json(
          { success: false, message: "Not allowed" },
          { status: 403 }
        );
      }
    }

    const bytes = Buffer.from(msg.fileData, "base64");
    const safeName = (msg.fileName || "attachment").replace(/[^\w.\- ]+/g, "_");

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": msg.fileType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Content-Length": String(bytes.length),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Download failed: ${message}` },
      { status: 500 }
    );
  }
}