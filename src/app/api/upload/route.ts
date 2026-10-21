// A37 FIX - Generic tenant file upload endpoint.
// Components like the CBT question bank (diagram images), school profile
// (logo), student records and classroom/assignment files already POST here,
// but the route itself was missing from the project. Files are stored base64
// in the UploadedFile table and served by GET /api/files/<id>.
// Requires the x-tenant-id header that the client fetch interceptor adds.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId } from "@/lib/cbt";

const MAX_BYTES = 5 * 1024 * 1024;

export async function GET() {
  return NextResponse.json({
    ok: true,
    version: "UPLOAD-A37FIX",
    endpoint: "POST /api/upload (FormData: file)",
    limits: "5 MB max, images / PDF / Word only",
  });
}

export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    if (!tenantId) {
      return NextResponse.json(
        { success: false, message: "Not signed in to a school" },
        { status: 401 }
      );
    }

    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!tenant) {
      return NextResponse.json(
        { success: false, message: "School not found" },
        { status: 401 }
      );
    }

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
    const allowed =
      mime.startsWith("image/") ||
      mime === "application/pdf" ||
      mime === "application/msword" ||
      mime ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    if (!allowed) {
      return NextResponse.json(
        { success: false, message: "Only image, PDF or Word files are allowed" },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const saved = await db.uploadedFile.create({
      data: {
        tenantId,
        name: file.name || "upload",
        type: mime,
        size: file.size,
        data: buffer.toString("base64"),
      },
    });

    return NextResponse.json({
      success: true,
      url: `/api/files/${saved.id}`,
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