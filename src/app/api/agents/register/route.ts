import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

// A37 - Agent application (PUBLIC endpoint).
// Agents are referral partners who bring schools to the platform. Every
// application starts as "pending" until the platform admin approves or
// declines it from the dev dashboard. Only APPROVED agents ever appear in
// the school registration dropdown or on the public verify page.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Unambiguous alphabet for referral codes: no O/0 and no I/1/l so the code
// can be read out loud over the phone or copied from WhatsApp without mistakes.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeReferralCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return `SD-${code}`;
}

async function uniqueReferralCode(): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = makeReferralCode();
    const clash = await db.agent.findUnique({ where: { referralCode: code } });
    if (!clash) return code;
  }
  // Practically unreachable (32^6 combinations) - timestamp fallback.
  return `SD-${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

const digitsOnly = (v: unknown) => String(v || "").replace(/\D/g, "");

export async function GET() {
  return NextResponse.json({
    ok: true,
    version: "AGENT-REG-A37",
    endpoint: "POST /api/agents/register",
    requiredFields: ["fullName", "email", "phone", "state", "bankName", "accountNumber", "accountName"],
    flow: "pending -> dev dashboard approve/decline -> approved agents appear in school registration dropdown + verify page",
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const fullName = String(body.fullName || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const phone = String(body.phone || "").trim();
    const whatsapp = String(body.whatsapp || body.phone || "").trim();
    const gender = String(body.gender || "").trim();
    const state = String(body.state || "").trim();
    const lga = String(body.lga || "").trim();
    const address = String(body.address || "").trim();
    const occupation = String(body.occupation || "").trim();
    const bankName = String(body.bankName || "").trim();
    const accountNumber = String(body.accountNumber || "").trim();
    const accountName = String(body.accountName || "").trim();
    const photoUrl = String(body.photoUrl || "").trim();
    const idDocUrl = String(body.idDocUrl || "").trim();

    // ---- Validation -----------------------------------------------------
    if (fullName.length < 3) {
      return NextResponse.json({ success: false, message: "Enter your full name (first and last name)" }, { status: 400 });
    }
    if (!EMAIL_RE.test(email)) {
      return NextResponse.json({ success: false, message: "Enter a valid email address" }, { status: 400 });
    }
    const phoneDigits = digitsOnly(phone);
    if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      return NextResponse.json({ success: false, message: "Enter a valid phone number (7-15 digits)" }, { status: 400 });
    }
    if (!state) {
      return NextResponse.json({ success: false, message: "Select or enter your state" }, { status: 400 });
    }
    if (!bankName) {
      return NextResponse.json({ success: false, message: "Enter your bank name (commission is paid to this bank)" }, { status: 400 });
    }
    const acctDigits = digitsOnly(accountNumber);
    if (acctDigits.length < 6 || acctDigits.length > 20) {
      return NextResponse.json({ success: false, message: "Enter a valid bank account number (6-20 digits)" }, { status: 400 });
    }
    if (!accountName) {
      return NextResponse.json({ success: false, message: "Enter the account name exactly as the bank knows it" }, { status: 400 });
    }

    // ---- Duplicate / re-application handling ----------------------------
    const existing = await db.agent.findFirst({ where: { email } });
    if (existing) {
      if (existing.status === "pending") {
        return NextResponse.json(
          { success: false, message: "You already have an application under review. Please wait for approval." },
          { status: 409 }
        );
      }
      if (existing.status === "approved" || existing.status === "suspended") {
        return NextResponse.json(
          { success: false, message: "This email is already registered as an agent. Contact support if you need changes." },
          { status: 409 }
        );
      }
      // status === "declined" -> allow a fresh re-application with new details
      const newCode = await uniqueReferralCode();
      const reapplied = await db.agent.update({
        where: { id: existing.id },
        data: {
          fullName,
          phone,
          whatsapp,
          gender,
          state,
          lga,
          address,
          occupation,
          bankName,
          accountNumber: acctDigits,
          accountName,
          photoUrl,
          idDocUrl,
          referralCode: newCode,
          status: "pending",
          declineReason: "",
          approvedAt: null,
        },
      });
      return NextResponse.json(
        {
          success: true,
          message: "Re-application received! Your previous application was declined - this one will be reviewed again.",
          data: { id: reapplied.id, referralCode: reapplied.referralCode, status: reapplied.status },
        },
        { status: 201 }
      );
    }

    // ---- Create the application -----------------------------------------
    const referralCode = await uniqueReferralCode();
    const agent = await db.agent.create({
      data: {
        fullName,
        email,
        phone,
        whatsapp,
        gender,
        state,
        lga,
        address,
        occupation,
        bankName,
        accountNumber: acctDigits,
        accountName,
        photoUrl,
        idDocUrl,
        referralCode,
        status: "pending",
      },
    });

    return NextResponse.json(
      {
        success: true,
        message: "Application received! The SchoolDesk team will review it and get back to you soon.",
        data: {
          id: agent.id,
          fullName: agent.fullName,
          referralCode: agent.referralCode,
          status: agent.status,
        },
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json(
        { success: false, message: "This email has already applied. Please use a different email or contact support." },
        { status: 409 }
      );
    }
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json(
      { success: false, message: `Agent registration failed: ${message}` },
      { status: 500 }
    );
  }
}