// src/components/results/report-card-sheet.tsx
// A46 — THE ONE REPORT CARD.
//
// This component renders the printable report card for BOTH portals:
//   - Admin/Teacher: Results page → Report dialog (result-view.tsx)
//   - Student:       My Results → View Report Card (student-results.tsx)
//
// Before A46 the two portals had two hand-copied card implementations that
// slowly drifted apart — the student printout lost the attendance days, the
// Grade, the resumption date, the principal signature and printed float dust
// like "879.9999999999999". Both portals now render THIS component with the
// same sections, the same styles and the same number formatting, so what the
// admin sees is EXACTLY what the student prints.
//
// The component is presentational only: callers prepare the data (scores,
// positions, remarks, attendance, resumption, signature) and pass it in.
// Positions displayed here are the LIVE school-wide figures computed by
// src/lib/live-results.ts.

'use client'

import React, { Fragment } from "react";
import { MapPin, Phone, Mail, Globe } from "lucide-react";
import type { ReportCardVisibility } from "@/lib/report-card-settings";

/* ------------------------------------------------------------------ */
/*  Shared types                                                       */
/* ------------------------------------------------------------------ */

export interface SheetTenant {
  name?: string | null;
  motto?: string | null;
  address?: string | null;
  state?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  logo?: string | null;
  primaryColor?: string | null;
}

export interface SheetStudent {
  fullname: string;
  regNo?: string;
  gender?: string;
  department?: string;
  klass: string;
  photoUrl?: string | null;
}

export interface SheetAttendance {
  present: number;
  absent: number;
  late: number;
  daysOpened: number;
}

export interface TermScoreInfo {
  score: number;
  source: "exam" | "previous" | "absent";
}

export interface StudentCumulativeInfo {
  studentId: string;
  studentName: string;
  regNumber: string;
  termScores: Record<number, TermScoreInfo>;
  availableTermsCount: number;
  cumulativeTotal: number;
  cumulativeAvg: number;
  rank: number;
}

export interface SubjectCumulativeData {
  subjectId: string;
  students: StudentCumulativeInfo[];
}

export interface SheetCumulative {
  isThirdTerm: boolean;
  prevTerms: number[];
  hasMissingTerms: boolean;
  missingTermLabels: string[];
  termsUsedCount: number;
  data: Record<string, SubjectCumulativeData>;
}

export interface SheetScore {
  id: string;
  subject: string;
  firstCa: number;
  secondCa: number;
  thirdCa: number;
  exam: number;
  total: number;
  /** Live per-subject rank within the class (0 / null = not ranked). */
  position?: number | null;
  subjectTotalStudents?: number | null;
}

export interface ReportCardSheetProps {
  tenant: SheetTenant | null;
  session: string;
  term: string;
  student: SheetStudent;
  scores: SheetScore[];
  caCount: number;
  caLabels: string[];
  examLabel: string;
  totalMax: number;
  /** Live summary — class + overall ranks and their denominators. */
  classPosition: number | null;
  classTotal: number;
  overallPosition: number | null;
  overallTotal: number;
  teacherRemark: string;
  principalRemark: string;
  attendance: SheetAttendance | null;
  /** "Days school opened" from the Term info dialog (attendance fallback). */
  noSchoolDays: number;
  nextTermBegins: string;
  signature: { name: string; imageUrl: string } | null;
  footerText: string | null;
  showWatermark?: boolean;
  visibility?: Partial<ReportCardVisibility>;
  cumulative?: SheetCumulative | null;
}

/* ------------------------------------------------------------------ */
/*  Shared helpers (single source — previously copied in both portals) */
/* ------------------------------------------------------------------ */

export function getGrade(score: number, classTitle: string): { grade: string; remark: string; color: string } {
  const isJss = classTitle.toUpperCase().startsWith("JSS");
  if (isJss) {
    if (score >= 70) return { grade: "A", remark: "Excellent", color: "bg-emerald-100 text-emerald-800" };
    if (score >= 60) return { grade: "B", remark: "Very Good", color: "bg-blue-100 text-blue-800" };
    if (score >= 50) return { grade: "C", remark: "Good", color: "bg-yellow-100 text-yellow-800" };
    if (score >= 40) return { grade: "P", remark: "Pass", color: "bg-orange-100 text-orange-800" };
    return { grade: "F", remark: "Fail", color: "bg-red-100 text-red-800" };
  }
  if (score >= 75) return { grade: "A1", remark: "Distinction", color: "bg-emerald-100 text-emerald-800" };
  if (score >= 70) return { grade: "B2", remark: "V.Good", color: "bg-teal-100 text-teal-800" };
  if (score >= 65) return { grade: "B3", remark: "Good", color: "bg-cyan-100 text-cyan-800" };
  if (score >= 60) return { grade: "C4", remark: "Credit", color: "bg-sky-100 text-sky-800" };
  if (score >= 55) return { grade: "C5", remark: "Credit", color: "bg-blue-100 text-blue-800" };
  if (score >= 50) return { grade: "C6", remark: "Credit", color: "bg-indigo-100 text-indigo-800" };
  if (score >= 45) return { grade: "D7", remark: "Pass", color: "bg-yellow-100 text-yellow-800" };
  if (score >= 40) return { grade: "E8", remark: "Pass", color: "bg-orange-100 text-orange-800" };
  return { grade: "F9", remark: "Fail", color: "bg-red-100 text-red-800" };
}

export function overallGrade(average: number): { grade: string; color: string } {
  if (average >= 70) return { grade: "Excellent", color: "bg-emerald-600" };
  if (average >= 60) return { grade: "Very Good", color: "bg-teal-600" };
  if (average >= 50) return { grade: "Good", color: "bg-yellow-600" };
  if (average >= 40) return { grade: "Pass", color: "bg-orange-600" };
  return { grade: "Fail", color: "bg-red-600" };
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function fmt(n: number): string {
  if (n === 0 || !Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : parseFloat(n.toFixed(1)).toString();
}

/** A45/A46: every score figure prints at exactly 2 decimal places (88.40,
 *  880.00) — never float dust like 879.9999999999999. */
export function fmt2(n: number | null | undefined): string {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(2) : "0.00";
}

/**
 * Map stored CA fields to displayed CA columns based on caCount.
 * caCount=1 -> [total - exam] (works with legacy data)
 * caCount=2 -> [firstCa, secondCa]
 * caCount=3 -> [firstCa, secondCa, thirdCa]
 */
export function mapCaScores(score: { firstCa: number; secondCa: number; thirdCa: number; exam: number; total: number }, caCount: number): number[] {
  if (caCount === 1) {
    return [(score.total || 0) - (score.exam || 0)];
  }
  const allCa = [score.firstCa, score.secondCa, score.thirdCa];
  return allCa.slice(0, caCount);
}

export function getInitials(name: string): string {
  return name.split(" ").filter(Boolean).map((w) => w[0]).join("").toUpperCase().slice(0, 2);
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result ? { r: parseInt(result[1], 16), g: parseInt(result[2], 16), b: parseInt(result[3], 16) } : null;
}

export function getPrimaryColor(color: string | null): string {
  if (color) { const rgb = hexToRgb(color); if (rgb) return color; }
  return "#065f46";
}
function getPrimaryColorLight(color: string | null): string {
  const base = getPrimaryColor(color);
  const rgb = hexToRgb(base);
  if (!rgb) return "#ecfdf5";
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.06)`;
}
function getPrimaryColorMed(color: string | null): string {
  const base = getPrimaryColor(color);
  const rgb = hexToRgb(base);
  if (!rgb) return "#d1fae5";
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.12)`;
}
function getPrimaryColorDarker(color: string | null): string {
  const base = getPrimaryColor(color);
  const rgb = hexToRgb(base);
  if (!rgb) return "#064e3b";
  return `rgb(${Math.max(0, rgb.r - 20)}, ${Math.max(0, rgb.g - 20)}, ${Math.max(0, rgb.b - 20)})`;
}

/* ================================================================== */
/*  ULTRA-COMPAT REPORT CARD STYLES (fits 15 subjects on 1 A4 page)    */
/* ================================================================== */

export function buildRCStyles(primaryColor: string | null) {
  const pc = getPrimaryColor(primaryColor);
  const pcDark = getPrimaryColorDarker(primaryColor);
  const pcLight = getPrimaryColorLight(primaryColor);
  const pcMed = getPrimaryColorMed(primaryColor);
  const pcRgb = hexToRgb(pc) || { r: 6, g: 95, b: 70 };

  return {
    card: {
      fontFamily: "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif",
      maxWidth: 780,
      margin: "0 auto",
      color: "#1a1a1a",
      fontSize: 11,
      lineHeight: 1.25,
    } as React.CSSProperties,

    /* ---- HEADER (compact) ---- */
    header: {
      background: `linear-gradient(135deg, ${pc} 0%, ${pcDark} 100%)`,
      color: "white",
      textAlign: "center" as const,
      borderRadius: "6px 6px 0 0",
      padding: "8px 16px 6px",
    },
    headerInner: {
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
    },
    headerLogoBox: {
      width: 52,
      height: 52,
      borderRadius: "50%",
      border: "2px solid rgba(255,255,255,0.4)",
      background: "rgba(255,255,255,0.1)",
      display: "flex",
      alignItems: "center" as const,
      justifyContent: "center" as const,
      flexShrink: 0,
      overflow: "hidden" as const,
    },
    headerLogoImg: { width: "100%", height: "100%", objectFit: "cover" as const },
    headerLogoInitials: { fontSize: 18, fontWeight: 800, color: "rgba(255,255,255,0.9)", fontFamily: "'Georgia', serif" },
    headerSchoolName: { fontSize: 18, fontWeight: 800, letterSpacing: 1.5, textTransform: "uppercase" as const, lineHeight: 1.15 },
    headerMotto: { fontSize: 9, fontStyle: "italic" as const, opacity: 0.85, marginTop: 1, letterSpacing: 0.3 },
    headerContactRow: {
      display: "flex", flexWrap: "wrap" as const, gap: "2px 12px", justifyContent: "center" as const,
      marginTop: 5, paddingTop: 5, borderTop: "1px solid rgba(255,255,255,0.2)", fontSize: 8, opacity: 0.8,
    },
    headerContactItem: { display: "inline-flex", alignItems: "center", gap: 3 },
    headerContactIcon: { width: 10, height: 10, opacity: 0.7 },

    /* ---- TITLE BAR ---- */
    reportTitle: {
      fontSize: 9, background: pcMed, color: pc, padding: "3px 12px",
      textAlign: "center" as const, fontWeight: 700, letterSpacing: 2, textTransform: "uppercase" as const,
      borderTop: `1px solid rgba(${pcRgb.r}, ${pcRgb.g}, ${pcRgb.b}, 0.2)`,
      borderBottom: `1px solid rgba(${pcRgb.r}, ${pcRgb.g}, ${pcRgb.b}, 0.2)`,
    },

    /* ---- BODY ---- */
    body: {
      border: "1px solid #e5e7eb", borderTop: "none",
      borderRadius: "0 0 6px 6px", padding: "8px 10px 6px", background: "white",
    },

    /* ---- INFO GRID (compact) ---- */
    infoGrid: {
      display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "1px 12px",
      padding: "5px 8px", background: pcLight,
      border: `1px solid rgba(${pcRgb.r}, ${pcRgb.g}, ${pcRgb.b}, 0.1)`,
      borderRadius: 5, marginBottom: 6, fontSize: 10,
    },
    infoLabel: { color: "#6b7280", fontSize: 9 },
    infoValue: { fontWeight: 600, color: "#111827", fontSize: 10 },

    /* ---- TABLE (ultra-compact for 15+ subjects) ---- */
    tableWrapper: {
      border: "1px solid #d1d5db", borderRadius: 4, overflow: "hidden" as const, marginBottom: 6,
    },
    table: { width: "100%", borderCollapse: "collapse" as const, fontSize: 10 },
    th: {
      background: pc, color: "white", padding: "3px 4px", textAlign: "center" as const,
      fontWeight: 600, fontSize: 8, letterSpacing: 0.3, textTransform: "uppercase" as const,
      borderRight: "1px solid rgba(255,255,255,0.15)",
    },
    thLeft: {
      background: pc, color: "white", padding: "3px 6px", textAlign: "left" as const,
      fontWeight: 600, fontSize: 8, letterSpacing: 0.3, textTransform: "uppercase" as const,
    },
    thLast: {
      background: pc, color: "white", padding: "3px 6px", textAlign: "left" as const,
      fontWeight: 600, fontSize: 8, letterSpacing: 0.3, textTransform: "uppercase" as const,
      borderRight: "none",
    },
    thCum: {
      background: "#1e40af", color: "white", padding: "3px 4px", textAlign: "center" as const,
      fontWeight: 700, fontSize: 7, letterSpacing: 0.3, textTransform: "uppercase" as const,
      borderRight: "1px solid rgba(255,255,255,0.15)",
    },
    td: {
      padding: "2px 4px", textAlign: "center" as const,
      borderBottom: "1px solid #f3f4f6", fontSize: 9,
    },
    tdLeft: {
      padding: "2px 6px", textAlign: "left" as const,
      borderBottom: "1px solid #f3f4f6", fontWeight: 500, fontSize: 9,
    },
    tdAlt: {
      padding: "2px 4px", textAlign: "center" as const,
      borderBottom: "1px solid #f3f4f6", fontSize: 9, background: pcLight,
    },
    tdAltLeft: {
      padding: "2px 6px", textAlign: "left" as const,
      borderBottom: "1px solid #f3f4f6", fontWeight: 500, fontSize: 9, background: pcLight,
    },
    tdCum: {
      padding: "2px 3px", textAlign: "center" as const,
      borderBottom: "1px solid #f3f4f6", fontSize: 8, fontWeight: 600,
      background: "#eff6ff", color: "#1e40af",
    },
    tdCumAlt: {
      padding: "2px 3px", textAlign: "center" as const,
      borderBottom: "1px solid #f3f4f6", fontSize: 8, fontWeight: 600,
      background: "#dbeafe", color: "#1e40af",
    },
    totalRow: {
      padding: "2px 4px", fontWeight: 700, background: pcLight, fontSize: 9,
    },

    /* ---- INLINE SUMMARY (single row, very compact) ---- */
    summaryRow: {
      display: "flex", gap: 0, marginBottom: 5, fontSize: 9, border: `1px solid rgba(${pcRgb.r}, ${pcRgb.g}, ${pcRgb.b}, 0.12)`, borderRadius: 4, overflow: "hidden" as const,
    },
    summaryCell: {
      flex: 1, textAlign: "center" as const, padding: "3px 4px", background: "white",
      borderRight: `1px solid rgba(${pcRgb.r}, ${pcRgb.g}, ${pcRgb.b}, 0.08)`,
    },
    summaryCellLast: {
      flex: 1, textAlign: "center" as const, padding: "3px 4px", background: "white",
    },
    summaryLabelInline: { fontSize: 7, color: "#6b7280", textTransform: "uppercase" as const, letterSpacing: 0.3 },
    summaryValueInline: { fontSize: 13, fontWeight: 700, color: pc },

    /* ---- POSITION (inline, compact) ---- */
    positionRow: {
      display: "flex", gap: 8, marginBottom: 5,
    },
    positionBox: {
      flex: 1, border: `1px solid ${pc}`, borderRadius: 4, padding: "4px 8px",
      textAlign: "center" as const, background: pcLight,
    },
    positionBox2: {
      flex: 1, border: "1px solid #b45309", borderRadius: 4, padding: "4px 8px",
      textAlign: "center" as const, background: "#fffbeb",
    },
    positionLabel: { fontSize: 7, color: "#6b7280", textTransform: "uppercase" as const, letterSpacing: 0.3 },
    positionValue: { fontSize: 18, fontWeight: 800, color: pc },
    positionValue2: { fontSize: 18, fontWeight: 800, color: "#b45309" },
    positionSub: { fontSize: 8, color: "#6b7280" },

    /* ---- REMARKS (compact) ---- */
    remarkSection: {
      border: `1px solid rgba(${pcRgb.r}, ${pcRgb.g}, ${pcRgb.b}, 0.1)`,
      borderRadius: 4, padding: "5px 8px", marginBottom: 4, background: pcLight,
    },
    remarkTitle: { fontSize: 8, fontWeight: 700, color: pc, marginBottom: 1, textTransform: "uppercase" as const, letterSpacing: 0.5 },
    remarkText: { fontSize: 9, color: "#374151", fontStyle: "italic" as const, minHeight: 16, padding: "1px 0" },

    /* ---- RESUMPTION ---- */
    resumptionBox: {
      background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 4,
      padding: "3px 8px", fontSize: 9, marginBottom: 4, color: "#92400e",
    },

    /* ---- SIGNATURES (compact) ---- */
    signatureGrid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginTop: 8, marginBottom: 4 },
    signatureBox: { textAlign: "center" as const },
    signatureLine: { borderTop: `1px dashed #9ca3af`, paddingTop: 3, marginTop: 28 },
    signatureName: { fontSize: 10, fontWeight: 600, color: "#111827", marginTop: 2 },
    signatureLabel: { fontSize: 8, color: "#6b7280", textTransform: "uppercase" as const, letterSpacing: 0.3 },
    signatureImg: { width: 70, height: 35, objectFit: "contain" as const, margin: "0 auto", display: "block" },

    /* ---- GRADING KEY (single-line) ---- */
    gradingKeyBox: {
      border: "1px solid #e5e7eb", borderRadius: 4, padding: "3px 8px", background: "#f9fafb", marginBottom: 4,
    },
    gradingKeyTitle: { fontSize: 7, fontWeight: 700, color: "#374151", marginBottom: 1, textTransform: "uppercase" as const, letterSpacing: 0.3 },
    gradingKeyGrid: { display: "flex", flexWrap: "wrap" as const, gap: "0 10px", fontSize: 7, color: "#4b5563" },

    /* ---- FOOTER ---- */
    footerText: { fontSize: 7, color: "#9ca3af", textAlign: "center" as const, marginTop: 4, paddingTop: 4, borderTop: "1px solid #f3f4f6" },

    /* ---- PHOTO (smaller) ---- */
    photoContainer: {
      width: 60, height: 60, borderRadius: 6, border: `2px solid ${pc}`,
      overflow: "hidden" as const, display: "flex", alignItems: "center" as const,
      justifyContent: "center" as const, background: pcLight, flexShrink: 0,
    },
    photoImg: { width: "100%", height: "100%", objectFit: "cover" as const },
    photoInitials: { fontSize: 20, fontWeight: 700, color: pc },

    /* ---- Grade badge ---- */
    gradeBadge: (color: string): React.CSSProperties => ({
      display: "inline-block", padding: "0px 5px", borderRadius: 3,
      fontWeight: 600, fontSize: 9,
      background: color.includes("emerald") ? "#d1fae5" : color.includes("teal") ? "#ccfbf1" : color.includes("cyan") ? "#cffafe" : color.includes("sky") ? "#e0f2fe" : color.includes("blue") ? "#dbeafe" : color.includes("indigo") ? "#e0e7ff" : color.includes("yellow") ? "#fef9c3" : color.includes("orange") ? "#ffedd5" : "#fee2e2",
      color: color.includes("emerald") ? "#065f46" : color.includes("teal") ? "#0f766e" : color.includes("cyan") ? "#0e7490" : color.includes("sky") ? "#0369a1" : color.includes("blue") ? "#1d4ed8" : color.includes("indigo") ? "#4338ca" : color.includes("yellow") ? "#854d0e" : color.includes("orange") ? "#9a3412" : "#991b1b",
    }),
  };
}

/* ================================================================== */
/*  PRINT HTML BUILDER — A4 single page, compact layout                */
/*  (shared so BOTH portals print pixel-identical output)              */
/* ================================================================== */

export function buildPrintHTML(
  content: string,
  primaryColor: string | null,
  studentName: string
): string {
  const pc = getPrimaryColor(primaryColor);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Report Card - ${studentName}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 6mm 8mm;
    }
    *, *::before, *::after { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      width: 210mm;
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
      color: #000;
      background: #fff;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
      font-size: 10pt;
      line-height: 1.2;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      page-break-inside: auto;
    }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th, td {
      border: 1px solid #bbb !important;
      padding: 2pt 3pt !important;
      font-size: 8pt !important;
      text-align: center;
    }
    th {
      background-color: ${pc} !important;
      color: #fff !important;
      font-weight: 600;
      font-size: 7pt !important;
      text-transform: uppercase;
      letter-spacing: 0.2px;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    th.cum-header {
      background-color: #1e40af !important;
    }
    td.cum-cell {
      background-color: #eff6ff !important;
      color: #1e40af !important;
      font-weight: 600;
      font-size: 7.5pt !important;
    }
    th[style*="text-align: left"] { text-align: left !important; }
    td[style*="text-align: left"]  { text-align: left !important; }
    /* Only restrict non-watermark images (passport, logos in header) */
    img:not(.wm-img) { max-width: 55px !important; max-height: 55px !important; }
    svg { width: 9px; height: 9px; display: inline-block; vertical-align: middle; }
    div, span, td, th {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body { overflow: hidden; }
    .missing-terms-notice {
      background-color: #fef3c7 !important;
      border: 1px solid #fbbf24 !important;
      color: #92400e !important;
      padding: 4px 8px;
      font-size: 7pt;
      border-radius: 4px;
      margin-top: 6px;
    }
    /* ===== WATERMARK: tiled across the page ===== */
    .watermark-overlay {
      position: fixed;
      top: 0; left: 0;
      width: 100%; height: 100%;
      pointer-events: none;
      z-index: 9999;
      overflow: hidden;
    }
    .watermark-overlay img {
      position: absolute;
      width: 140px;
      height: 140px;
      opacity: 0.06;
      object-fit: contain;
      transform: rotate(-30deg);
    }
    .watermark-overlay .wm-1 { top: 10%; left: 8%; }
    .watermark-overlay .wm-2 { top: 10%; right: 8%; }
    .watermark-overlay .wm-3 { top: 38%; left: 20%; }
    .watermark-overlay .wm-4 { top: 38%; right: 20%; }
    .watermark-overlay .wm-5 { top: 65%; left: 12%; }
    .watermark-overlay .wm-6 { top: 65%; right: 12%; }
    .watermark-overlay .wm-7 { top: 88%; left: 30%; }
    .watermark-overlay .wm-8 { top: 88%; right: 30%; }
    /* Hide screen watermark in print window */
    [data-watermark-screen] { display: none !important; }
  </style>
</head>
<body>
 ${content}
  <script>
    // Auto-scale report card to fill A4 page
    (function() {
      var card = document.querySelector('[data-report-card]');
      if (!card) return;
      setTimeout(function() {
        var pageW = document.documentElement.clientWidth || 794;
        var pageH = document.documentElement.clientHeight || 1123;
        var cardW = card.scrollWidth;
        var cardH = card.scrollHeight;
        var scaleX = pageW / cardW;
        var scaleY = pageH / cardH;
        var scale = Math.min(scaleX, scaleY, 1.35);
        if (scale > 1.01) {
          card.style.transformOrigin = 'top left';
          card.style.transform = 'scale(' + scale + ')';
          card.style.width = (cardW * scale) + 'px';
          card.style.height = (cardH * scale) + 'px';
        }
      }, 300);
    })();
  </script>
</body>
</html>`;
}

/* ------------------------------------------------------------------ */
/*  THE CARD                                                           */
/* ------------------------------------------------------------------ */

const DEFAULT_VISIBILITY: Partial<ReportCardVisibility> = {
  header: true,
  titleBar: true,
  studentPhoto: true,
  studentInfo: true,
  subjectTable: true,
  subjectsTakenLine: true,
  summaryStats: true,
  positionSection: true,
  teacherRemark: true,
  principalRemark: true,
  resumptionInfo: true,
  signatures: true,
  gradingKey: true,
  footer: true,
};

export default function ReportCardSheet(props: ReportCardSheetProps) {
  const {
    tenant,
    session,
    term,
    student,
    scores,
    caCount,
    caLabels,
    examLabel,
    totalMax,
    classPosition,
    classTotal,
    overallPosition,
    overallTotal,
    teacherRemark,
    principalRemark,
    attendance,
    noSchoolDays,
    nextTermBegins,
    signature,
    footerText,
    showWatermark = false,
    cumulative = null,
  } = props;

  const vis = { ...DEFAULT_VISIBILITY, ...(props.visibility || {}) };
  const RC = buildRCStyles(tenant?.primaryColor ?? null);
  const pc = getPrimaryColor(tenant?.primaryColor ?? null);
  const logo = tenant?.logo || "";

  const isCumulative = !!cumulative;
  const stuCumFor = (subject: string): StudentCumulativeInfo | undefined =>
    cumulative?.data[subject]?.students.find(
      (s) => s.studentName.toLowerCase() === student.fullname.toLowerCase()
    );

  /* ---- summary figures (computed ONCE, from the rows actually shown) ---- */
  const hasScores = scores.length > 0;

  const studentTotalFromScores = hasScores
    ? parseFloat(scores.reduce((s, e) => s + (e.total || 0), 0).toFixed(1))
    : 0;

  let cumGrandTotal = 0;
  let cumGrandAvg = 0;
  if (isCumulative && cumulative) {
    let totalCumSum = 0;
    let subjectsWithCumData = 0;
    for (const sc of scores) {
      const stuCum = stuCumFor(sc.subject);
      if (stuCum && stuCum.cumulativeAvg > 0) {
        totalCumSum += stuCum.cumulativeAvg;
        subjectsWithCumData++;
      }
    }
    cumGrandTotal = parseFloat(scores.reduce((s, sc) => {
      const stuCum = stuCumFor(sc.subject);
      return s + (stuCum?.cumulativeTotal ?? sc.total);
    }, 0).toFixed(1));
    cumGrandAvg = subjectsWithCumData > 0
      ? parseFloat((totalCumSum / subjectsWithCumData).toFixed(1))
      : 0;
  }

  const displayTotal = isCumulative ? cumGrandTotal : studentTotalFromScores;
  const displayAverage = isCumulative && cumGrandAvg > 0
    ? cumGrandAvg
    : hasScores
      ? Math.round((studentTotalFromScores / scores.length) * 100) / 100
      : 0;

  const passedCount = scores.filter((sc) => {
    if (isCumulative && cumulative) {
      const stuCum = stuCumFor(sc.subject);
      if (stuCum && stuCum.cumulativeAvg > 0) return stuCum.cumulativeAvg >= 40;
    }
    return (sc.total || 0) >= 40;
  }).length;

  /* ---- column totals (TOTAL row) ---- */
  const caTotals: number[] = new Array(caCount).fill(0);
  for (const sc of scores) {
    mapCaScores(sc, caCount).forEach((val, i) => { caTotals[i] += val || 0; });
  }
  const examTotal = scores.reduce((s, e) => s + (e.exam || 0), 0);

  /* ---- render helper: one cumulative term cell ---- */
  const renderTermScoreCell = (termNum: number, stuInfo: StudentCumulativeInfo | undefined, isAlt: boolean) => {
    const ts = stuInfo?.termScores[termNum];
    const style = isAlt ? RC.tdCumAlt : RC.tdCum;
    if (ts) {
      if (ts.source === "absent") {
        return (
          <td className="cum-cell" style={style}>
            <span style={{ color: "#dc2626", fontWeight: 700, fontSize: 8 }}>ABS</span>
          </td>
        );
      }
      return (
        <td className="cum-cell" style={style}>
          {fmt(ts.score)}
          {ts.source === "previous" && (
            <sup style={{ fontSize: 7, color: "#b45309", marginLeft: 1 }}>M</sup>
          )}
        </td>
      );
    }
    return (
      <td className="cum-cell" style={style}>
        <span style={{ color: "#aaa" }}>—</span>
      </td>
    );
  };

  /* position text: never print "0th" — an unranked student shows "—" */
  const posText = (p: number | null | undefined) =>
    p && p > 0 ? ordinal(p) : "—";

  return (
    <React.Fragment>
      {/* ===== SCREEN WATERMARK (hidden on print, replaced by tiled print watermark) ===== */}
      {showWatermark && logo && (
        <div
          data-watermark-screen
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%) rotate(-30deg)",
            pointerEvents: "none",
            zIndex: 50,
          }}
        >
          <img src={logo} alt="" className="wm-img" style={{ width: 200, height: 200, opacity: 0.05, objectFit: "contain" }} />
        </div>
      )}

      {/* ===== PRINT WATERMARK (hidden on screen, tiled across page on print) ===== */}
      {showWatermark && logo && (
        <div className="watermark-overlay" style={{ display: "none" }}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <img key={n} src={logo} alt="" className={`wm-img wm-${n}`} />
          ))}
        </div>
      )}

      <div data-report-card style={RC.card}>

        {/* ======== HEADER ======== */}
        {vis.header && (
          <div style={RC.header}>
            <div style={RC.headerInner}>
              <div style={RC.headerLogoBox}>
                {tenant?.logo ? <img src={tenant.logo} alt="School logo" style={RC.headerLogoImg} /> : <span style={RC.headerLogoInitials}>{getInitials(tenant?.name || "School")}</span>}
              </div>
              <div>
                <div style={RC.headerSchoolName}>{tenant?.name || "School Name"}</div>
                {tenant?.motto && <div style={RC.headerMotto}>&ldquo;{tenant.motto}&rdquo;</div>}
              </div>
            </div>
            <div style={RC.headerContactRow}>
              {tenant?.address && <span style={RC.headerContactItem}><MapPin style={RC.headerContactIcon} />{tenant.address}{tenant?.state && `, ${tenant.state}`}</span>}
              {tenant?.phone && <span style={RC.headerContactItem}><Phone style={RC.headerContactIcon} />{tenant.phone}</span>}
              {tenant?.email && <span style={RC.headerContactItem}><Mail style={RC.headerContactIcon} />{tenant.email}</span>}
              {tenant?.website && <span style={RC.headerContactItem}><Globe style={RC.headerContactIcon} />{tenant.website}</span>}
            </div>
          </div>
        )}

        {/* Title bar */}
        {vis.titleBar && (
          <div style={RC.reportTitle}>{term} Report Card &mdash; {session}</div>
        )}

        <div style={RC.body}>
          {/* ======== INFO + PHOTO ======== */}
          {(vis.studentPhoto || vis.studentInfo) && (
            <div style={{ display: "flex", gap: 10, marginBottom: 5, alignItems: "flex-start" }}>
              {vis.studentPhoto && (
                <div style={RC.photoContainer}>
                  {student.photoUrl ? <img src={student.photoUrl} alt="passport" style={RC.photoImg} /> : <span style={RC.photoInitials}>{getInitials(student.fullname)}</span>}
                </div>
              )}
              {vis.studentInfo && (
                <div style={{ ...RC.infoGrid, flex: 1 }}>
                  <div><span style={RC.infoLabel}>Name:</span> <span style={RC.infoValue}>{student.fullname.toUpperCase()}</span></div>
                  <div><span style={RC.infoLabel}>Reg No:</span> <span style={RC.infoValue}>{student.regNo || "N/A"}</span></div>
                  <div><span style={RC.infoLabel}>Gender:</span> <span style={RC.infoValue}>{student.gender || "N/A"}</span></div>
                  {student.department && (
                    <div><span style={RC.infoLabel}>Department:</span> <span style={RC.infoValue}>{student.department}</span></div>
                  )}
                  <div><span style={RC.infoLabel}>Class:</span> <span style={RC.infoValue}>{student.klass}</span></div>
                  <div><span style={RC.infoLabel}>Session:</span> <span style={RC.infoValue}>{session}</span></div>
                  <div><span style={RC.infoLabel}>Term:</span> <span style={RC.infoValue}>{term}</span></div>
                  <div><span style={RC.infoLabel}>No. in Class:</span> <span style={RC.infoValue}>{classTotal > 0 ? classTotal : "N/A"}</span></div>
                </div>
              )}
            </div>
          )}

          {/* ======== SUBJECT TABLE ======== */}
          {vis.subjectTable && (
            <div style={RC.tableWrapper}>
              <table style={RC.table}>
                <thead>
                  <tr>
                    <th style={{ ...RC.th, width: 22 }}>#</th>
                    <th style={{ ...RC.thLeft }}>Subject</th>
                    {caLabels.map((label, i) => (
                      <th key={`ca-h-${i}`} style={RC.th}>{label}</th>
                    ))}
                    <th style={RC.th}>{examLabel}</th>
                    <th style={RC.th}>Total</th>
                    {/* ===== CUMULATIVE COLUMNS ===== */}
                    {isCumulative && cumulative && (
                      <>
                        {cumulative.isThirdTerm && (
                          <th className="cum-header" style={RC.thCum}>1st Term</th>
                        )}
                        <th className="cum-header" style={RC.thCum}>
                          {cumulative.isThirdTerm ? "2nd Term" : "1st Term"}
                        </th>
                        <th className="cum-header" style={RC.thCum}>Actual</th>
                        <th className="cum-header" style={RC.thCum}>Cum Total</th>
                        <th className="cum-header" style={RC.thCum}>
                          Cum Avg
                          {cumulative.hasMissingTerms && (
                            <span style={{ display: "block", fontSize: 7, fontWeight: "normal", opacity: 0.9 }}>
                              ({cumulative.termsUsedCount}T)
                            </span>
                          )}
                        </th>
                      </>
                    )}
                    {/* ===== SUBJECT GRADE / RANK ===== */}
                    <th style={RC.th}>Gr</th>
                    <th style={RC.th}>S/Rank</th>
                    <th style={RC.thLast}>Remark</th>
                  </tr>
                </thead>
                <tbody>
                  {scores.map((sc, idx) => {
                    const isAlt = idx % 2 === 1;
                    const stuCum = isCumulative ? stuCumFor(sc.subject) : undefined;

                    /* Grade: cumulative avg for 2nd/3rd term, current total for 1st */
                    const gradeInput = isCumulative && stuCum && stuCum.cumulativeAvg > 0
                      ? stuCum.cumulativeAvg
                      : sc.total;
                    const g = getGrade(gradeInput, student.klass);
                    const rank = sc.position || 0;

                    const cumStyle = isAlt ? RC.tdCumAlt : RC.tdCum;
                    const mappedCa = mapCaScores(sc, caCount);

                    return (
                      <tr key={sc.id}>
                        <td style={isAlt ? RC.tdAlt : RC.td}>{idx + 1}</td>
                        <td style={isAlt ? RC.tdAltLeft : RC.tdLeft}>{sc.subject}</td>
                        {mappedCa.map((val, i) => (
                          <td key={`ca-${i}`} style={isAlt ? RC.tdAlt : RC.td}>{val}</td>
                        ))}
                        <td style={isAlt ? RC.tdAlt : RC.td}>
                          {(sc.exam === 0 && mappedCa.some(v => v > 0)) ? (
                            <span style={{ color: "#dc2626", fontWeight: 700, fontSize: 8 }}>ABS</span>
                          ) : sc.exam}
                        </td>
                        <td style={{ ...(isAlt ? RC.tdAlt : RC.td), fontWeight: 700 }}>{fmt2(sc.total)}</td>

                        {/* ===== CUMULATIVE CELLS ===== */}
                        {isCumulative && cumulative && (
                          <>
                            {cumulative.prevTerms.map((tNum) => (
                              <Fragment key={`prev-t${tNum}`}>
                                {renderTermScoreCell(tNum, stuCum, isAlt)}
                              </Fragment>
                            ))}
                            <td className="cum-cell" style={{ ...cumStyle, fontWeight: 800 }}>
                              {fmt2(sc.total)}
                            </td>
                            <td className="cum-cell cum-total-cell" style={{ ...cumStyle, fontWeight: 800, color: "#065f46" }}>
                              {stuCum && stuCum.cumulativeTotal > 0 ? fmt2(stuCum.cumulativeTotal) : <span style={{ color: "#aaa" }}>—</span>}
                            </td>
                            <td className="cum-cell" style={cumStyle}>
                              {stuCum && stuCum.cumulativeAvg > 0 ? (
                                <span style={{ fontWeight: 700 }}>{fmt2(stuCum.cumulativeAvg)}</span>
                              ) : (
                                <span style={{ color: "#aaa" }}>—</span>
                              )}
                            </td>
                          </>
                        )}

                        {/* ===== SUBJECT GRADE / RANK ===== */}
                        <td style={isAlt ? RC.tdAlt : RC.td}>
                          <span style={RC.gradeBadge(g.color)}>{g.grade}</span>
                        </td>
                        <td style={isAlt ? RC.tdAlt : RC.td}>
                          {rank > 0 ? (
                            <span style={{ fontWeight: 700, fontSize: 9, color: rank <= 3 ? "#1e40af" : "#374151" }}>
                              {rank}
                            </span>
                          ) : "—"}
                        </td>
                        <td style={{ ...(isAlt ? RC.tdAlt : RC.td), textAlign: "left", fontSize: 8 }}>{g.remark}</td>
                      </tr>
                    );
                  })}
                  {/* TOTAL ROW */}
                  <tr>
                    <td style={{ ...RC.totalRow, textAlign: "left", borderRight: "none" }} colSpan={2}>TOTAL</td>
                    {caTotals.map((t, i) => (
                      <td key={`ca-tot-${i}`} style={RC.totalRow}>{fmt2(t)}</td>
                    ))}
                    <td style={RC.totalRow}>{fmt2(examTotal)}</td>
                    <td style={{ ...RC.totalRow, fontWeight: 800, color: pc }}>{fmt2(studentTotalFromScores)}</td>

                    {/* ===== CUMULATIVE TOTALS ROW ===== */}
                    {isCumulative && cumulative && (
                      <>
                        {cumulative.prevTerms.map((tNum) => (
                          <td key={`tot-t${tNum}`} className="cum-cell" style={{ ...RC.totalRow, background: "#dbeafe", color: "#1e40af", fontWeight: 700 }}>
                            {(() => {
                              const sum = parseFloat(scores.reduce((s, sc) => {
                                const stuCum = stuCumFor(sc.subject);
                                const ts = stuCum?.termScores[tNum];
                                return s + (ts?.score || 0);
                              }, 0).toFixed(1));
                              return sum > 0 ? fmt2(sum) : "—";
                            })()}
                          </td>
                        ))}
                        <td className="cum-cell" style={{ ...RC.totalRow, background: "#dbeafe", color: "#1e40af", fontWeight: 800 }}>
                          {fmt2(studentTotalFromScores)}
                        </td>
                        <td className="cum-cell" style={{ ...RC.totalRow, background: "#d1fae5", color: "#065f46", fontWeight: 800 }}>
                          {isCumulative ? fmt2(cumGrandTotal) : "—"}
                        </td>
                        <td className="cum-cell" style={{ ...RC.totalRow, background: "#dbeafe", color: "#1e40af", fontWeight: 700 }}>
                          {cumGrandAvg > 0 ? fmt2(cumGrandAvg) : "—"}
                        </td>
                      </>
                    )}

                    {/* Grade + S/Rank + Remark totals - empty */}
                    <td style={RC.totalRow}></td>
                    <td style={RC.totalRow}></td>
                    <td style={RC.totalRow}></td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* ======== NO-SCORES NOTE (never show a grade with no subjects) ======== */}
          {!hasScores && (
            <div className="missing-terms-notice" style={{
              marginTop: 4, marginBottom: 4, padding: "5px 10px",
              background: "#fef3c7", border: "1px solid #fbbf24",
              borderRadius: 4, fontSize: 8, color: "#92400e",
            }}>
              <strong>No subject scores recorded for this student in this term.</strong>{" "}
              Summary values and positions are left blank instead of showing stored
              figures that no subject rows support. Enter the scores on the Scores
              page (check the student&apos;s name spelling in the register) and this
              card will fill in automatically.
            </div>
          )}

          {/* Subjects taken line */}
          {vis.subjectsTakenLine && (
            <div style={{ fontSize: 8, color: "#374151", marginBottom: 4, fontStyle: "italic" }}>
              Subjects Taken: {scores.length} | Total Obtainable: {totalMax * scores.length} | Obtained: {fmt2(displayTotal)}
            </div>
          )}

          {/* ======== MISSING TERMS NOTICE ======== */}
          {isCumulative && cumulative?.hasMissingTerms && (
            <div className="missing-terms-notice" style={{
              marginTop: 4, marginBottom: 4, padding: "5px 10px",
              background: "#fef3c7", border: "1px solid #fbbf24",
              borderRadius: 4, fontSize: 8, color: "#92400e",
            }}>
              <strong>Note:</strong> Score data for {cumulative.missingTermLabels.join(" and ")} Term
              {cumulative.missingTermLabels.length > 1 ? "s" : ""} is not available. Cumulative average
              is calculated using <strong>{cumulative.termsUsedCount} term{cumulative.termsUsedCount !== 1 ? "s" : ""}</strong> of
              data only. To improve accuracy, enter previous term scores via the &quot;Previous Term Scores&quot; section.
              <sup style={{ fontSize: 7, color: "#b45309", marginLeft: 2 }}>(M)</sup> = Manually entered score.
            </div>
          )}

          {/* ======== SUMMARY + POSITION ======== */}
          <div style={{ display: "flex", gap: 5, marginBottom: 5 }}>
            {vis.summaryStats && (
              <div style={{ ...RC.summaryRow, flex: 1 }}>
                <div style={RC.summaryCell}>
                  <div style={RC.summaryLabelInline}>Total Score</div>
                  <div style={RC.summaryValueInline}>
                    {fmt2(displayTotal)}
                    {isCumulative && cumulative?.hasMissingTerms && (
                      <sup style={{ fontSize: 7, color: "#b45309", marginLeft: 2 }}>(cumul.)</sup>
                    )}
                  </div>
                </div>
                <div style={RC.summaryCell}>
                  <div style={RC.summaryLabelInline}>Average</div>
                  <div style={RC.summaryValueInline}>
                    {hasScores ? fmt2(displayAverage) : "—"}
                    {isCumulative && cumulative?.hasMissingTerms && (
                      <sup style={{ fontSize: 7, color: "#b45309", marginLeft: 2 }}>({cumulative.termsUsedCount}T)</sup>
                    )}
                  </div>
                </div>
                <div style={RC.summaryCell}>
                  <div style={RC.summaryLabelInline}>Grade</div>
                  <div style={{ fontSize: 11, fontWeight: 700 }}>
                    {hasScores ? (
                      <span style={{ background: overallGrade(displayAverage).color, color: "black", padding: "1px 8px", borderRadius: 10, fontSize: 9, fontWeight: 600 }}>
                        {overallGrade(displayAverage).grade}
                      </span>
                    ) : "—"}
                  </div>
                </div>
                <div style={RC.summaryCell}>
                  <div style={RC.summaryLabelInline}>Passed</div>
                  <div style={{ ...RC.summaryValueInline, color: "#059669", fontSize: 12 }}>{hasScores ? passedCount : "—"}</div>
                </div>
                <div style={RC.summaryCellLast}>
                  <div style={RC.summaryLabelInline}>Failed</div>
                  <div style={{ ...RC.summaryValueInline, color: "#dc2626", fontSize: 12 }}>{hasScores ? scores.length - passedCount : "—"}</div>
                </div>
              </div>
            )}
          </div>

          {/* ======== POSITION ======== */}
          {vis.positionSection && (
            <div style={RC.positionRow}>
              <div style={RC.positionBox}>
                <div style={RC.positionLabel}>Class Position</div>
                <div style={RC.positionValue}>{posText(classPosition)}</div>
                <div style={RC.positionSub}>out of {classTotal > 0 ? classTotal : "—"}</div>
              </div>
              <div style={RC.positionBox2}>
                <div style={RC.positionLabel}>Overall Position</div>
                <div style={RC.positionValue2}>{posText(overallPosition)}</div>
                <div style={RC.positionSub}>
                  {overallTotal > 0 ? <>out of {overallTotal} in school</> : "\u00a0"}
                </div>
              </div>
            </div>
          )}

          {/* ======== REMARKS ======== */}
          {vis.teacherRemark && (
            <div style={RC.remarkSection}>
              <div style={RC.remarkTitle}>Class Teacher&apos;s Remark</div>
              <div style={RC.remarkText}>{teacherRemark || <span style={{ color: "#9ca3af" }}>No remark entered.</span>}</div>
            </div>
          )}
          {vis.principalRemark && (
            <div style={RC.remarkSection}>
              <div style={RC.remarkTitle}>Principal&apos;s Comment</div>
              <div style={RC.remarkText}>{principalRemark || <span style={{ color: "#9ca3af" }}>No comment entered.</span>}</div>
            </div>
          )}

          {/* ======== RESUMPTION + ATTENDANCE ======== */}
          {vis.resumptionInfo && (
            <div style={RC.resumptionBox}>
              <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap" as const, gap: 4 }}>
                {/* A42/A46: the attendance line always prints — "days opened"
                    from the term info, Present/Absent from the Attendance
                    registers — identical on BOTH portals. */}
                <span>
                  <strong>Attendance:</strong>{" "}
                  {(() => {
                    const opened = noSchoolDays || attendance?.daysOpened || 0;
                    const att = attendance;
                    const hasMarks = !!att && att.present + att.absent + att.late > 0;
                    if (hasMarks) {
                      return (
                        <>
                          Present <strong>{att!.present}</strong>
                          {att!.late > 0 ? (<> &middot; Late <strong>{att!.late}</strong></>) : null}
                          {" "}&middot; Absent <strong>{att!.absent}</strong>
                          {opened > 0 ? <> &mdash; out of <strong>{opened}</strong> days school opened</> : null}
                        </>
                      );
                    }
                    return (
                      <>School Opened for <strong>{opened > 0 ? opened : "__"} days</strong></>
                    );
                  })()}
                </span>
                <span><strong>Next Term Begins:</strong> {nextTermBegins || "__"}</span>
              </div>
            </div>
          )}

          {/* ======== SIGNATURES (Principal only) ======== */}
          {vis.signatures && (
            <div style={{ textAlign: "center", marginTop: 8, marginBottom: 4 }}>
              <div>
                {signature?.imageUrl && <img src={signature.imageUrl} alt="Principal signature" style={{ height: 60, width: "auto", objectFit: "contain", display: "block", margin: "0 auto" }} />}
                <div style={{ borderTop: "1px dashed #9ca3af", paddingTop: 3, marginTop: 20 }}>
                  <div style={{ fontSize: 10, fontWeight: 600, color: "#111827", marginTop: 2 }}>{signature?.name || "____________________"}</div>
                  <div style={{ fontSize: 8, color: "#6b7280", textTransform: "uppercase" as const, letterSpacing: 0.3 }}>Principal</div>
                </div>
              </div>
            </div>
          )}

          {/* ======== GRADING KEY ======== */}
          {vis.gradingKey && (
            <div style={RC.gradingKeyBox}>
              <div style={RC.gradingKeyTitle}>Grading Key</div>
              {student.klass.toUpperCase().startsWith("JSS") ? (
                <div style={RC.gradingKeyGrid}>
                  <span><strong>A:</strong> 70-100 (Excellent)</span>
                  <span><strong>B:</strong> 60-69 (V.Good)</span>
                  <span><strong>C:</strong> 50-59 (Good)</span>
                  <span><strong>P:</strong> 40-49 (Pass)</span>
                  <span><strong>F:</strong> 0-39 (Fail)</span>
                </div>
              ) : (
                <div style={RC.gradingKeyGrid}>
                  <span><strong>A1:</strong> 75-100</span>
                  <span><strong>B2:</strong> 70-74</span>
                  <span><strong>B3:</strong> 65-69</span>
                  <span><strong>C4:</strong> 60-64</span>
                  <span><strong>C5:</strong> 55-59</span>
                  <span><strong>C6:</strong> 50-54</span>
                  <span><strong>D7:</strong> 45-49</span>
                  <span><strong>E8:</strong> 40-44</span>
                  <span><strong>F9:</strong> 0-39</span>
                </div>
              )}
            </div>
          )}

          {/* Footer */}
          {vis.footer && footerText && (
            <div style={RC.footerText}>
              {footerText}
            </div>
          )}
        </div>
      </div>
    </React.Fragment>
  );
}
