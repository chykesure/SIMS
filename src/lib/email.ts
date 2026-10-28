// src/lib/email.ts

import nodemailer from "nodemailer";

// A37-13b - host/port are overridable, and connect failures on the implicit
// SSL port (465) automatically retry on the submission port (587). Some
// networks (and some hosts) block outbound 465, which showed up as
// "connect ETIMEDOUT ... :465" and silently killed the registration emails.
const SMTP_HOST = process.env.SMTP_EMAIL_HOST || "chyksys.com";
const SMTP_PORT = Number(process.env.SMTP_EMAIL_PORT || 465);

function buildTransport(port: number) {
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: port === 465,
    auth: {
      user: "info@chyksys.com",
      pass: process.env.SMTP_EMAIL_PASS,
    },
    connectionTimeout: 15000,
  });
}

function isConnectFailure(error: unknown): boolean {
  const code = (error as { code?: string })?.code || "";
  return (
    code === "ETIMEDOUT" ||
    code === "ESOCKET" ||
    code === "ECONNREFUSED" ||
    code === "ECONNRESET"
  );
}

interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
}

interface PasswordResetEmailParams {
  schoolName: string;
  userName: string;
  resetCode: string;
}

interface RegistrationEmailParams {
  schoolName: string;
  adminName: string;
  adminEmail: string;
  plan: string;
}

export async function sendEmail({ to, subject, html }: SendEmailParams): Promise<boolean> {
  const mailOptions = {
    from: `"Chyksys" <info@chyksys.com>`,
    to,
    subject,
    html,
  };
  try {
    await buildTransport(SMTP_PORT).sendMail(mailOptions);
    return true;
  } catch (error) {
    // A37-13b - port 465 unreachable on this network? Retry via 587.
    if (SMTP_PORT === 465 && isConnectFailure(error)) {
      console.warn("Email: port 465 unreachable, retrying on port 587...");
      try {
        await buildTransport(587).sendMail(mailOptions);
        return true;
      } catch (error587) {
        console.error("Failed to send email on ports 465 and 587:", error587);
        return false;
      }
    }
    console.error("Failed to send email:", error);
    return false;
  }
}

export function buildRegistrationEmail({
  schoolName,
  adminName,
  adminEmail,
  plan,
}: RegistrationEmailParams): string {
  return `
    <div style="max-width:600px;margin:0 auto;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;background:#f8fafc;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
      <div style="background:linear-gradient(135deg,#1e40af,#3b82f6);padding:32px;text-align:center;">
        <h1 style="color:#fff;margin:0;font-size:28px;">SchoolDesk</h1>
        <p style="color:#bfdbfe;margin:8px 0 0;font-size:14px;">School Intelligence Management System</p>
      </div>
      <div style="padding:32px;">
        <h2 style="color:#1e293b;margin:0 0 16px;">Welcome, ${schoolName}!</h2>
        <p style="color:#475569;line-height:1.7;font-size:15px;">
          Thank you for registering with SchoolDesk. Your school has been successfully signed up on the 
          <strong>${plan}</strong> plan by <strong>${adminName}</strong> (${adminEmail}).
        </p>
        <div style="background:#fffbeb;border-left:4px solid #f59e0b;padding:16px;margin:24px 0;border-radius:0 8px 8px 0;">
          <p style="margin:0;color:#92400e;font-size:14px;">
            <strong>Pending Payment Approval:</strong> Your registration is currently pending. 
            Our Cloud Engineer needs to verify and approve your payment for the <strong>Security &amp; Cloud Storage</strong> term 
            before your account is fully activated.
          </p>
        </div>
        <p style="color:#475569;line-height:1.7;font-size:15px;">
          You will receive a follow-up email once your payment has been verified and your account is activated. 
          If you have any questions, feel free to reach out to our support team.
        </p>
        <div style="text-align:center;margin:32px 0 0;">
          <p style="color:#94a3b8;font-size:12px;margin:0;">&copy; ${new Date().getFullYear()} SchoolDesk. All rights reserved.</p>
        </div>
      </div>
    </div>
  `;
}

export function buildPasswordResetEmail({
  schoolName,
  userName,
  resetCode,
}: PasswordResetEmailParams): string {
  return `
    <div style="max-width:600px;margin:0 auto;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;background:#f8fafc;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
      <div style="background:linear-gradient(135deg,#1e40af,#3b82f6);padding:32px;text-align:center;">
        <h1 style="color:#fff;margin:0;font-size:28px;">SchoolDesk</h1>
        <p style="color:#bfdbfe;margin:8px 0 0;font-size:14px;">${schoolName}</p>
      </div>
      <div style="padding:32px;">
        <h2 style="color:#1e293b;margin:0 0 8px;">Password Reset Request</h2>
        <p style="color:#475569;line-height:1.7;font-size:15px;">
          Hi <strong>${userName}</strong>, we received a request to reset your password on <strong>${schoolName}</strong>.
        </p>
        <div style="background:#f0f9ff;border:2px dashed #3b82f6;border-radius:12px;padding:24px;margin:24px 0;text-align:center;">
          <p style="color:#64748b;font-size:13px;margin:0 0 8px;">Your password reset code is:</p>
          <p style="color:#1e40af;font-size:36px;font-weight:bold;letter-spacing:8px;margin:0;font-family:monospace;">${resetCode}</p>
        </div>
        <div style="background:#fffbeb;border-left:4px solid #f59e0b;padding:16px;margin:24px 0;border-radius:0 8px 8px 0;">
          <p style="margin:0;color:#92400e;font-size:14px;">
            <strong>This code expires in 15 minutes.</strong> If you did not request this reset, 
            please ignore this email — your password will remain unchanged.
          </p>
        </div>
        <p style="color:#475569;line-height:1.7;font-size:15px;">
          If you're having trouble, contact your school administrator for assistance.
        </p>
        <div style="text-align:center;margin:32px 0 0;">
          <p style="color:#94a3b8;font-size:12px;margin:0;">&copy; ${new Date().getFullYear()} SchoolDesk. All rights reserved.</p>
        </div>
      </div>
    </div>
  `;
}