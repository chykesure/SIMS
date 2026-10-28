// src/app/api/dev/email-action/route.ts
// A37-13 - one-click Approve / Reject from the dev notification email.
//
// The links inside the approval emails point here with an HMAC-signed
// token (see src/lib/dev-approval-mail.ts). Processing mirrors the Dev
// dashboard routes exactly:
//   evidence -> POST /api/dev/payment-evidence  (verify / reject)
//   due      -> PUT  /api/dev/monthly-dues      (approve / reject)
// The dashboard flow stays fully functional - this is an additional path,
// not a replacement. reviewedBy records that the decision came from email.

import { db } from "@/lib/db";
import { verifyApprovalToken } from "@/lib/dev-approval-mail";

const REVIEWER = "Chyketech (email approval)";

// --- Result page helpers -----------------------------------------------------

function page(
  tone: "ok" | "warn" | "error",
  title: string,
  body: string
): Response {
  const color = tone === "ok" ? "#16a34a" : tone === "warn" ? "#d97706" : "#dc2626";
  const bg = tone === "ok" ? "#f0fdf4" : tone === "warn" ? "#fffbeb" : "#fef2f2";
  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Chyksys - Payment Approval</title>
      </head>
      <body style="margin:0;padding:24px;background:#f1f5f9;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;">
        <div style="max-width:520px;margin:48px auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <div style="background:linear-gradient(135deg,#1e40af,#3b82f6);padding:24px;text-align:center;">
            <h1 style="color:#ffffff;margin:0;font-size:22px;">Chyksys</h1>
            <p style="color:#bfdbfe;margin:4px 0 0;font-size:13px;">Payment Approval</p>
          </div>
          <div style="padding:32px;text-align:center;">
            <div style="background:${bg};border:1px solid ${color};border-radius:10px;padding:28px 20px;">
              <p style="color:${color};font-size:20px;font-weight:bold;margin:0 0 10px;">${title}</p>
              <p style="color:#475569;font-size:14px;line-height:1.7;margin:0;">${body}</p>
            </div>
            <p style="color:#94a3b8;font-size:12px;margin:24px 0 0;">You can safely close this tab.</p>
          </div>
        </div>
      </body>
    </html>
  `;
  return new Response(html, {
    status: tone === "error" ? 500 : tone === "warn" ? 403 : 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

// --- GET /api/dev/email-action?k=&id=&a=&exp=&sig= ---------------------------

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const check = verifyApprovalToken(searchParams);

    if (!check.ok) {
      return page("warn", "Link cannot be used", check.reason);
    }

    const now = new Date();

    // -- Full-license / subscription evidence (PaymentEvidence) ---------------
    if (check.kind === "evidence") {
      const evidence = await db.paymentEvidence.findUnique({
        where: { id: check.id },
      });

      if (!evidence) {
        return page("warn", "Record not found", "This payment evidence no longer exists.");
      }
      if (evidence.status !== "pending") {
        return page(
          "warn",
          "Already processed",
          `This payment evidence was already ${evidence.status}. No further action taken.`
        );
      }

      if (check.action === "reject") {
        await db.paymentEvidence.update({
          where: { id: evidence.id },
          data: {
            status: "rejected",
            reviewedBy: REVIEWER,
            reviewedAt: now,
            reviewNote: "Payment evidence rejected via email approval link.",
          },
        });
        await db.activityLog.create({
          data: {
            tenantId: evidence.tenantId,
            action: "payment_rejected",
            details: `Payment evidence (${evidence.id.slice(0, 8)}...) for ${evidence.targetPlan} plan was rejected via email approval link.`,
          },
        });
        return page(
          "ok",
          "Payment rejected",
          `${evidence.tenantName}'s ${evidence.targetPlan} plan evidence was rejected. The school can upload fresh evidence.`
        );
      }

      // approve === verify (mirrors the dashboard verify flow)
      const planConfig = await db.subscriptionPlan.findUnique({
        where: { planKey: evidence.targetPlan },
      });
      if (!planConfig) {
        return page(
          "error",
          "Unknown plan",
          `The plan "${evidence.targetPlan}" on this evidence is not configured. Please process it from the Dev dashboard.`
        );
      }

      const planStart = now;
      const planEnd = new Date(
        now.getTime() + planConfig.validityDays * 24 * 60 * 60 * 1000
      );

      await db.paymentEvidence.update({
        where: { id: evidence.id },
        data: {
          status: "verified",
          reviewedBy: REVIEWER,
          reviewedAt: now,
          reviewNote: `Approved via email. ${evidence.targetPlan} plan activated.`,
        },
      });

      await db.tenant.update({
        where: { id: evidence.tenantId },
        data: {
          status: "active",
          plan: evidence.targetPlan,
          maxStudents: planConfig.maxStudents,
          maxUsers: planConfig.maxUsers,
          planStart,
          planEnd,
        },
      });

      await db.activityLog.create({
        data: {
          tenantId: evidence.tenantId,
          action: "payment_verified",
          details: `Payment evidence (${evidence.id.slice(0, 8)}...) approved via email link. Tenant plan upgraded to ${evidence.targetPlan} (maxStudents: ${planConfig.maxStudents}, maxUsers: ${planConfig.maxUsers}, validity: ${planConfig.validityDays} days). Plan expires: ${planEnd.toISOString()}`,
        },
      });

      return page(
        "ok",
        "Payment approved",
        `${evidence.tenantName} is now on the ${evidence.targetPlan} plan. The school has been activated automatically.`
      );
    }

    // -- Monthly maintenance dues (MonthlyDue) --------------------------------
    const due = await db.monthlyDue.findUnique({ where: { id: check.id } });

    if (!due) {
      return page("warn", "Record not found", "This monthly due record no longer exists.");
    }
    if (due.reviewedBy) {
      return page(
        "warn",
        "Already processed",
        `This monthly due (${due.month}) was already reviewed. No further action taken.`
      );
    }

    if (check.action === "approve") {
      await db.monthlyDue.update({
        where: { id: due.id },
        data: {
          reviewedBy: REVIEWER,
          reviewNote: "Approved via email approval link.",
          reviewedAt: now,
        },
      });
      return page(
        "ok",
        "Dues approved",
        `${due.tenantName}'s monthly dues for ${due.month} are now marked as reviewed.`
      );
    }

    // reject: reset to unpaid so the school can re-upload
    await db.monthlyDue.update({
      where: { id: due.id },
      data: {
        status: "unpaid",
        evidenceFileData: "",
        evidenceFileName: "",
        evidenceFileType: "",
        evidenceFileSize: "",
        reference: "",
        note: "",
        reviewedBy: REVIEWER,
        reviewNote: "Rejected via email approval link - school can re-upload.",
        reviewedAt: now,
      },
    });
    return page(
      "ok",
      "Dues rejected",
      `${due.tenantName}'s monthly dues evidence for ${due.month} was rejected. The school can re-upload.`
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";
    console.error("Email approval action failed:", error);
    return page("error", "Action failed", `Something went wrong: ${message}`);
  }
}