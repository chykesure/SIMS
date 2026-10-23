import { NextResponse } from "next/server";

// A37-7 - NUBAN ACCOUNT NAME VERIFICATION (PUBLIC endpoint).
// Used by /agent-register: when an applicant types a 10-digit account
// number and picks a bank, the page calls this endpoint to fetch the
// account name straight from the bank, so typos and wrong accounts are
// caught before they can swallow an agent's commission.
//
// Provider: Paystack "Resolve Account Number"
//   GET https://api.paystack.co/bank/resolve?account_number=...&bank_code=...
// Enable it by adding this line to .env (a TEST key is free):
//   PAYSTACK_SECRET_KEY=sk_test_xxxxxxxxxxxxxxxxxxxxxxxx
// If the key is not set the endpoint answers configured:false and the
// form falls back to manual account-name entry. Nothing breaks either way.
//
// Rate limit: simple in-memory sliding window (10 requests per minute per
// IP) so a public page can never burn Paystack verification credits.

const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 10;
const hits = new Map<string, number[]>();

function allow(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX_PER_WINDOW) {
    hits.set(ip, list);
    return false;
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) {
    // keep the map from growing forever on a public endpoint
    for (const [k, v] of hits) {
      if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
    }
  }
  return true;
}

export async function GET() {
  // A37-7c - report which Paystack mode the server is in WITHOUT leaking the
  // key. Test mode shows the unlimited "Paystack Test Bank" option in the
  // form; live mode hides it. Paystack caps test-mode REAL-bank resolves at
  // 3 per day, so testers should use the Test Bank option for repeat tests.
  const key = String(process.env.PAYSTACK_SECRET_KEY || "").trim();
  const mode = !key
    ? "unconfigured"
    : key.startsWith("sk_live_")
      ? "live"
      : "test";
  return NextResponse.json({
    ok: true,
    version: "AGENT-NUBAN-VERIFY-A37-10",
    endpoint: "POST /api/agents/resolve-account",
    body: { accountNumber: "10 digits", bankCode: "CBN/Paystack bank code" },
    configured: Boolean(key),
    mode,
    flow: "agent-register auto-fills the account name after the bank lookup",
  });
}

export async function POST(request: Request) {
  try {
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      "unknown";
    if (!allow(ip)) {
      return NextResponse.json(
        {
          success: false,
          verified: false,
          message: "Too many verification attempts. Please wait a minute and try again.",
        },
        { status: 429 }
      );
    }

    const body = await request.json();
    const accountNumber = String(body.accountNumber || "").replace(/\D/g, "");
    const bankCode = String(body.bankCode || "").trim();

    if (accountNumber.length !== 10) {
      return NextResponse.json(
        {
          success: false,
          verified: false,
          message: "Nigerian bank account numbers are exactly 10 digits.",
        },
        { status: 400 }
      );
    }
    if (!bankCode) {
      return NextResponse.json(
        { success: false, verified: false, message: "Select a bank first." },
        { status: 400 }
      );
    }

    const key = String(process.env.PAYSTACK_SECRET_KEY || "").trim();
    if (!key) {
      // Graceful fallback: the form lets the applicant type the name manually.
      return NextResponse.json({
        success: true,
        verified: false,
        configured: false,
        // A37-10 - applicant-facing wording. This message is shown on the
        // public /agent-register page, so it must not mention servers,
        // keys or configuration.
        message:
          "Instant bank name checking is temporarily unavailable. Please type your account name exactly as your bank knows it.",
      });
    }

    const url =
      "https://api.paystack.co/bank/resolve" +
      `?account_number=${encodeURIComponent(accountNumber)}` +
      `&bank_code=${encodeURIComponent(bankCode)}`;

    let upstream: Response;
    try {
      upstream = await fetch(url, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      return NextResponse.json({
        success: true,
        verified: false,
        configured: true,
        // A37-10 - applicant-facing wording (see the unconfigured branch).
        message:
          "Instant name checking is temporarily unavailable. Please type your account name exactly as your bank knows it.",
      });
    }

    const payload = (await upstream.json().catch(() => null)) as
      | {
        status?: boolean;
        message?: string;
        data?: { account_name?: string; account_number?: string };
      }
      | null;

    if (
      upstream.ok &&
      payload &&
      payload.status &&
      payload.data &&
      payload.data.account_name
    ) {
      return NextResponse.json({
        success: true,
        verified: true,
        configured: true,
        accountName: String(payload.data.account_name),
        accountNumber: String(payload.data.account_number || accountNumber),
      });
    }

    const message =
      (payload && typeof payload.message === "string" && payload.message) ||
      "We could not verify that account number with the selected bank. Check the details or type the name manually.";
    return NextResponse.json({
      success: true,
      verified: false,
      configured: true,
      message,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Verification service error";
    return NextResponse.json({
      success: true,
      verified: false,
      message: `Verification failed: ${message}. Please type your account name manually.`,
    });
  }
}