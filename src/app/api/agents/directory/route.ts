import { NextResponse } from "next/server";
import { db } from "@/lib/db";

// A37 - Public agent directory (PUBLIC endpoint, two modes).
//
// 1. NO ?q param  -> dropdown list for school registration: APPROVED agents
//    only, minimal fields. NEVER exposes bank details or email here.
// 2. ?q=<code|phone|name> -> verification search for the public
//    "Verify an Agent" page: schools type what their agent gave them and
//    see whether that person is a real, approved SchoolDesk agent.
//    Contact info is only returned for APPROVED agents.

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") || "").trim();

    // ---- Mode 1: approved agents for the school registration dropdown ----
    if (!q) {
      const agents = await db.agent.findMany({
        where: { status: "approved" },
        select: {
          id: true,
          fullName: true,
          referralCode: true,
          state: true,
          photoUrl: true,
        },
        orderBy: { fullName: "asc" },
      });
      return NextResponse.json({
        success: true,
        version: "AGENT-DIR-A37",
        data: {
          agents: agents.map((a) => ({
            id: a.id,
            fullName: a.fullName,
            referralCode: a.referralCode,
            state: a.state,
            photoUrl: a.photoUrl,
          })),
        },
      });
    }

    // ---- Mode 2: verification search ------------------------------------
    const code = q.toUpperCase();
    const matches = await db.agent.findMany({
      where: {
        OR: [
          { referralCode: code },
          { phone: { contains: q } },
          { whatsapp: { contains: q } },
          { fullName: { contains: q } },
        ],
      },
      select: {
        fullName: true,
        referralCode: true,
        state: true,
        status: true,
        photoUrl: true,
        phone: true,
      },
      take: 8,
      orderBy: { fullName: "asc" },
    });

    return NextResponse.json({
      success: true,
      version: "AGENT-DIR-A37",
      data: {
        query: q,
        results: matches.map((a) => ({
          fullName: a.fullName,
          referralCode: a.referralCode,
          state: a.state,
          status: a.status,
          verified: a.status === "approved",
          photoUrl: a.photoUrl,
          // Only verified agents get their phone echoed back - a school can
          // then confirm it is the same number their "agent" gave them.
          phone: a.status === "approved" ? a.phone : "",
        })),
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { success: false, message: `Agent directory lookup failed: ${message}` },
      { status: 500 }
    );
  }
}