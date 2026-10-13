// src/app/api/cbt/health/route.ts
// A17 — VERSION PROBE.
// Open http://localhost:3000/api/cbt/health in the browser (or curl it).
// If the JSON does NOT say drop "A17", the running server is executing a
// stale build or a different copy of the project folder — restart clean.

import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      drop: "A17",
      probe: "api/cbt/health",
      time: new Date().toISOString(),
      hint: 'If drop is not "A17", you are running a stale build or a different project folder copy.',
    },
    { headers: { "x-cbt-drop": "A17", "cache-control": "no-store" } }
  );
}