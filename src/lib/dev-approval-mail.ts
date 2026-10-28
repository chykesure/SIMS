// src/lib/dev-approval-mail.ts
// A37-13 - email-based payment approvals for the developer.
//
// When a school uploads payment evidence (full license) or monthly dues
// evidence, the developer receives an email at DEV_GMAIL_USER containing
// the payment details, the uploaded evidence file, and one-click
// Approve / Reject buttons. The buttons link to
// /api/dev/email-action with an HMAC-SHA256 signed token (id + action +
// expiry), so only the links inside the email can trigger a decision.
// The Dev dashboard approval flow is untouched - both paths stay valid.

import crypto from "crypto";
import nodemailer from "nodemailer";

// --- Configuration (all optional - mail is skipped when not configured) -----
const GMAIL_USER = process.env.DEV_GMAIL_USER || "";
const GMAIL_APP_PASS = (process.env.DEV_GMAIL_APP_PASS || "").replace(/\s+/g, "");

// A37-13b - host/port are overridable for networks that block port 465.
// If the submission connection cannot be established on 465, sending falls
// back to port 587 (STARTTLS) automatically - most firewalls that block
// 465 still allow 587.
const SMTP_HOST = process.env.DEV_SMTP_HOST || "smtp.gmail.com";
const SMTP_PORT = Number(process.env.DEV_SMTP_PORT || 465);

// How long the Approve / Reject links stay clickable.
const TOKEN_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

// Skip attaching huge files to keep the email deliverable
// (5M base64 chars is roughly 3.7MB of raw file).
const MAX_ATTACH_BASE64 = 5 * 1024 * 1024;

function tokenSecret(): string {
  // DEV_APPROVAL_SECRET is preferred; the Gmail app password is an
  // acceptable fallback because it is already a secret of the same owner.
  return (
    process.env.DEV_APPROVAL_SECRET ||
    GMAIL_APP_PASS ||
    "chyksys-dev-approval-fallback-secret"
  );
}

export function mailConfigured(): boolean {
  return GMAIL_USER !== "" && GMAIL_APP_PASS !== "";
}

// --- Signed action tokens ----------------------------------------------------

export type ApprovalKind = "evidence" | "due";
export type ApprovalAction = "approve" | "reject";

function sign(data: string): string {
  return crypto.createHmac("sha256", tokenSecret()).update(data).digest("hex");
}

export function buildApprovalUrl(
  origin: string,
  kind: ApprovalKind,
  id: string,
  action: ApprovalAction
): string {
  const exp = Date.now() + TOKEN_TTL_MS;
  const sig = sign(`${kind}.${id}.${action}.${exp}`);
  const qs = new URLSearchParams({
    k: kind,
    id,
    a: action,
    exp: String(exp),
    sig,
  });
  return `${origin}/api/dev/email-action?${qs.toString()}`;
}

export type TokenCheck =
  | { ok: true; kind: ApprovalKind; id: string; action: ApprovalAction }
  | { ok: false; reason: string };

export function verifyApprovalToken(q: URLSearchParams): TokenCheck {
  const kind = q.get("k");
  const id = q.get("id");
  const action = q.get("a");
  const expStr = q.get("exp");
  const sig = q.get("sig");

  if (!kind || !id || !action || !expStr || !sig) {
    return { ok: false, reason: "This approval link is incomplete." };
  }
  if (kind !== "evidence" && kind !== "due") {
    return { ok: false, reason: "Unknown approval type." };
  }
  if (action !== "approve" && action !== "reject") {
    return { ok: false, reason: "Unknown approval action." };
  }

  const exp = Number(expStr);
  if (!Number.isFinite(exp)) {
    return { ok: false, reason: "This approval link is corrupted." };
  }
  if (Date.now() > exp) {
    return {
      ok: false,
      reason:
        "This approval link has expired. Please approve or reject from the Dev dashboard.",
    };
  }

  const expected = sign(`${kind}.${id}.${action}.${exp}`);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return {
      ok: false,
      reason:
        "This approval link is invalid. Please approve or reject from the Dev dashboard.",
    };
  }

  return { ok: true, kind, id, action };
}

// --- Gmail transporter (lazy) ------------------------------------------------

let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;

function buildTransport(port: number) {
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: port === 465,
    auth: {
      user: GMAIL_USER,
      pass: GMAIL_APP_PASS,
    },
    connectionTimeout: 15000,
  });
}

function getTransporter() {
  if (!mailConfigured()) return null;
  if (!transporter) {
    transporter = buildTransport(SMTP_PORT);
  }
  return transporter;
}

// True when the failure looks like "the network would not let us connect"
// rather than a rejected password or a refused message.
function isConnectFailure(error: unknown): boolean {
  const code = (error as { code?: string })?.code || "";
  return (
    code === "ETIMEDOUT" ||
    code === "ESOCKET" ||
    code === "ECONNREFUSED" ||
    code === "ECONNRESET"
  );
}

// --- Records accepted by the mailer -----------------------------------------

export interface EvidenceRecord {
  id: string;
  tenantName: string;
  tenantEmail?: string;
  type?: string; // new_subscription | renewal | upgrade
  targetPlan?: string;
  amountUSD?: number;
  amountNGN?: number;
  fileName?: string;
  fileType?: string;
  fileData?: string; // base64, possibly with a data-URL prefix
  reference?: string;
  note?: string;
  createdAt?: Date;
}

export interface DueRecord {
  id: string;
  tenantName: string;
  month: string; // "2025-08"
  amount: number;
  evidenceFileName?: string;
  evidenceFileType?: string;
  evidenceFileData?: string; // base64, possibly with a data-URL prefix
  reference?: string;
  note?: string;
  createdAt?: Date;
}

// --- HTML helpers ------------------------------------------------------------

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stripDataUrl(base64: string): { raw: string; mime: string } {
  const commaIdx = base64.indexOf(",");
  if (commaIdx !== -1 && base64.slice(0, 5).toLowerCase() === "data:") {
    const mime = base64.slice(5, commaIdx).split(";")[0] || "";
    return { raw: base64.slice(commaIdx + 1), mime };
  }
  return { raw: base64, mime: "" };
}

function naira(amount: number | undefined): string {
  return `NGN ${Number(amount || 0).toLocaleString()}`;
}

function shell(title: string, inner: string): string {
  return `
    <div style="max-width:600px;margin:0 auto;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;background:#f8fafc;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
      <div style="background:linear-gradient(135deg,#1e40af,#3b82f6);padding:28px;text-align:center;">
        <h1 style="color:#fff;margin:0;font-size:26px;">Chyksys</h1>
        <p style="color:#bfdbfe;margin:6px 0 0;font-size:13px;">Payment Approval Request</p>
      </div>
      <div style="padding:28px;">
        <h2 style="color:#1e293b;margin:0 0 16px;font-size:20px;">${esc(title)}</h2>
        ${inner}
        <p style="color:#94a3b8;font-size:12px;line-height:1.6;margin:24px 0 0;">
          Buttons expire in 14 days. You can always approve or reject from the
          Dev dashboard instead. This mailbox is send-only.
        </p>
        <div style="text-align:center;margin:24px 0 0;">
          <p style="color:#94a3b8;font-size:12px;margin:0;">&copy; ${new Date().getFullYear()} Chyksys. All rights reserved.</p>
        </div>
      </div>
    </div>
  `;
}

function detailRow(label: string, value: string): string {
  if (!value) return "";
  return `
    <tr>
      <td style="padding:8px 12px;color:#64748b;font-size:13px;white-space:nowrap;vertical-align:top;">${esc(label)}</td>
      <td style="padding:8px 12px;color:#0f172a;font-size:13px;font-weight:600;">${value}</td>
    </tr>
  `;
}

function actionButtons(approveUrl: string, rejectUrl: string): string {
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px auto 8px;">
      <tr>
        <td style="padding:0 8px;">
          <a href="${approveUrl}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:14px 34px;border-radius:8px;">Approve Payment</a>
        </td>
        <td style="padding:0 8px;">
          <a href="${rejectUrl}" style="display:inline-block;background:#dc2626;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:14px 34px;border-radius:8px;">Reject</a>
        </td>
      </tr>
    </table>
  `;
}

function evidenceDetails(record: EvidenceRecord): string {
  const typeLabel =
    record.type === "renewal"
      ? "Renewal"
      : record.type === "upgrade"
        ? "Upgrade"
        : "New subscription";
  return `
    <table role="presentation" style="width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;border-collapse:collapse;">
      ${detailRow("School", esc(record.tenantName))}
      ${detailRow("Payment type", typeLabel)}
      ${detailRow("Plan", esc(record.targetPlan || ""))}
      ${detailRow("Amount (USD)", esc(record.amountUSD ? `$${Number(record.amountUSD).toLocaleString()}` : ""))}
      ${detailRow("Amount (NGN)", esc(record.amountNGN ? naira(record.amountNGN) : ""))}
      ${detailRow("Reference", esc(record.reference || ""))}
      ${detailRow("Note", esc(record.note || ""))}
      ${detailRow("File", esc(record.fileName || ""))}
      ${detailRow("Uploaded", record.createdAt ? new Date(record.createdAt).toUTCString() : "")}
    </table>
  `;
}

function dueDetails(record: DueRecord): string {
  return `
    <table role="presentation" style="width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;border-collapse:collapse;">
      ${detailRow("School", esc(record.tenantName))}
      ${detailRow("Month", esc(record.month))}
      ${detailRow("Amount", naira(record.amount))}
      ${detailRow("Reference", esc(record.reference || ""))}
      ${detailRow("Note", esc(record.note || ""))}
      ${detailRow("File", esc(record.evidenceFileName || ""))}
      ${detailRow("Uploaded", record.createdAt ? new Date(record.createdAt).toUTCString() : "")}
    </table>
  `;
}

// --- Main entry --------------------------------------------------------------

export async function sendDevApprovalEmail(params: {
  kind: ApprovalKind;
  origin: string;
  record: EvidenceRecord | DueRecord;
}): Promise<void> {
  if (!mailConfigured()) {
    // A37-13 - visible trace so a missing config is never a silent no-op
    console.warn(
      "Dev approval email SKIPPED: DEV_GMAIL_USER / DEV_GMAIL_APP_PASS are not set"
    );
    return;
  }
  const tx = getTransporter();
  if (!tx) return;

  const { kind, origin, record } = params;
  const approveUrl = buildApprovalUrl(origin, kind, record.id, "approve");
  const rejectUrl = buildApprovalUrl(origin, kind, record.id, "reject");

  // Evidence file: attach (and embed inline for images) when small enough.
  const base64 =
    kind === "evidence"
      ? (record as EvidenceRecord).fileData || ""
      : (record as DueRecord).evidenceFileData || "";
  const fileName =
    kind === "evidence"
      ? (record as EvidenceRecord).fileName || ""
      : (record as DueRecord).evidenceFileName || "";
  const fileType =
    kind === "evidence"
      ? (record as EvidenceRecord).fileType || ""
      : (record as DueRecord).evidenceFileType || "";

  const attachments: Array<Record<string, unknown>> = [];
  let inlineImage = "";
  let sizeNote = "";

  if (base64) {
    const { raw, mime } = stripDataUrl(base64);
    const isImage = (fileType || mime).startsWith("image/");
    const safeName = (fileName || (isImage ? "evidence.png" : "evidence.pdf")).replace(
      /[^a-zA-Z0-9._-]/g,
      "_"
    );
    if (raw.length <= MAX_ATTACH_BASE64) {
      attachments.push({
        filename: safeName,
        content: Buffer.from(raw, "base64"),
        contentType: fileType || mime || "application/octet-stream",
        cid: "evidence-file",
      });
      if (isImage) {
        inlineImage = `
          <div style="text-align:center;margin:20px 0 0;">
            <p style="color:#64748b;font-size:13px;margin:0 0 8px;">Uploaded evidence:</p>
            <img src="cid:evidence-file" alt="Payment evidence" style="max-width:100%;border:1px solid #e2e8f0;border-radius:8px;" />
          </div>
        `;
      }
    } else {
      sizeNote = `
        <p style="color:#92400e;background:#fffbeb;border-left:4px solid #f59e0b;padding:12px;border-radius:0 8px 8px 0;font-size:13px;">
          The evidence file is too large to attach. View it in the Dev dashboard.
        </p>
      `;
    }
  }

  let subject: string;
  let title: string;
  let details: string;

  if (kind === "evidence") {
    const ev = record as EvidenceRecord;
    subject = `[Chyksys] Approval needed: ${ev.tenantName} - ${ev.type || "new_subscription"} (${ev.targetPlan || "?"} plan) - ${ev.amountNGN ? naira(ev.amountNGN) : "amount not stated"}`;
    title = "A school uploaded payment evidence";
    details = evidenceDetails(ev);
  } else {
    const due = record as DueRecord;
    subject = `[Chyksys] Approval needed: ${due.tenantName} - monthly dues ${due.month} - ${naira(due.amount)}`;
    title = "A school uploaded monthly dues evidence";
    details = dueDetails(due);
  }

  const html = shell(
    title,
    `
      ${details}
      ${actionButtons(approveUrl, rejectUrl)}
      ${inlineImage}
      ${sizeNote}
    `
  );

  const mailOptions = {
    from: `"Chyksys Approvals" <${GMAIL_USER}>`,
    to: GMAIL_USER,
    subject,
    html,
    attachments,
  };

  try {
    await tx.sendMail(mailOptions);
  } catch (sendError) {
    // A37-13b - port 465 blocked on this network? Retry via 587 (STARTTLS).
    if (SMTP_PORT === 465 && isConnectFailure(sendError)) {
      console.warn(
        "Dev approval email: port 465 unreachable, retrying on port 587..."
      );
      await buildTransport(587).sendMail(mailOptions);
    } else {
      throw sendError;
    }
  }
  console.log(
    `Dev approval email SENT to ${GMAIL_USER} (${kind}: ${record.id})`
  );
}