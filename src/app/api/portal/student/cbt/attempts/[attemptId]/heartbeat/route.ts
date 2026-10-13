// src/app/api/portal/student/cbt/attempts/[attemptId]/heartbeat/route.ts
// Keeps the pausable exam clock running while the student is connected.
// The client pings this every ~20s; the server deducts only the time elapsed
// since the last confirmed ping, so a dropped connection / logout / closed tab
// pauses the countdown automatically. Auto-submits when the clock hits zero
// or the exam window has closed.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireStudent, tickAttempt } from "@/lib/cbt";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ attemptId: string }> }
) {
  try {
    const { attemptId } = await params;
    const auth = await requireStudent(request);
    if (!auth.ok) {
      return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
    }
    const { student } = auth;

    const attempt = await db.cbtAttempt.findFirst({
      where: { id: attemptId, tenantId: student.tenantId, studentId: student.id },
      include: { exam: { select: { endsAt: true } } },
    });
    if (!attempt) return NextResponse.json({ success: false, message: "Attempt not found" }, { status: 404 });

    const tick = await tickAttempt(attempt, attempt.exam.endsAt);

    if (tick.expired) {
      // Closed server-side — the client will call submit (idempotent) to collect the outcome
      return NextResponse.json({ success: true, data: { expired: true, remainingSeconds: 0 } });
    }

    return NextResponse.json({
      success: true,
      data: { expired: false, remainingSeconds: tick.remainingSeconds },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Heartbeat failed: ${message}` }, { status: 500 });
  }
}