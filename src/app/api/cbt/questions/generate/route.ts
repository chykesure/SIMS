// src/app/api/cbt/questions/generate/route.ts
// CBT Question Bank - AI-generated ORIGINAL practice questions (JAMB/WAEC style)
// A26: batch sizes up to 70 (auto-chunked into <=10-question AI calls, run 3 at a
// time), multi-topic lists (one per line / comma separated, spread across chunks),
// and anti-repeat memory - every call receives the stems already in the bank
// (+ everything generated earlier in the same request) with strict instructions
// not to repeat or paraphrase them. Results are deduped against the bank again
// before returning, so batch 2 on the same topic list produces NEW questions.
// A34: qType="theory" generates WAEC/NECO Paper 2 style THEORY questions, each
// with a marking guide (modelAnswer) and realistic marks. Theory chunks are 5
// questions per AI call (marking guides are long).
// A35: qType="both" (new default) generates OBJECTIVE + THEORY together in one
// request - so one click builds a complete paper and the teacher cannot forget
// the theory half. "objective" / "theory" still work exactly as before.
// A36: two teacher-requested upgrades:
//   1. CUSTOM COUNTS - when qType="both" the teacher sends objCount and
//      theoryCount and gets EXACTLY that split (e.g. 15 objective + 5 theory).
//      Missing/zero counts fall back to the 60/40 auto split.
//   2. DIAGRAM QUESTIONS - body.diagrams = "none" (default) | "objective" |
//      "theory" | "both". When enabled, about a third of the affected chunks
//      are written as DIAGRAM-BASED questions ("The diagram below shows ...").
//      The AI cannot draw images, so each diagram question carries a
//      "diagram" field: a precise description of what the school should draw
//      or paste. The teacher attaches the real image on the question (existing
//      image upload) and it flows to the printed paper automatically.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole, jsonError } from "@/lib/cbt";
import { groqModelCandidates, openaiModelCandidates, geminiModelCandidates } from "@/lib/ai-models";
import { difficultyCalibration, schemeBlock, systemPromptFor, parseClassLevel, type SchemeEntryLite } from "@/lib/ai-calibration";

const DAILY_LIMIT = parseInt(process.env.TEACHER_DAILY_AI_LIMIT || process.env.AI_DAILY_LIMIT || "20", 10);
const MAX_PER_BATCH = 70;   // questions per request (client picks 5..70)
const CHUNK_SIZE = 10;      // questions per single AI call
const CONCURRENCY = 3;      // AI calls in flight at once
const MAX_TOPICS = 20;      // topic lines accepted per request
const BANK_STEMS_FETCH = 300; // recent bank stems loaded for the avoid list
const BANK_STEMS_PROMPT = 150; // stems actually placed in the prompt (most recent)
const STEM_CLIP = 120;      // max chars of each stem shown to the model

const SYSTEM_PROMPT =
  "You are an expert Nigerian exam question writer for JAMB and WAEC style tests. " +
  "You write ORIGINAL questions aligned with the NERDC curriculum. " +
  "Always respond with pure valid JSON only - no markdown fences, no commentary.";

// A38 - kept as the senior/unknown fallback; stage-matched prompts come from
// systemPromptFor() so junior/primary/nursery classes never get JAMB/WAEC-standard
// questions. See ai-calibration.ts.

function resolveProvider(): { name: string; key: string }[] {
  const providers: { name: string; key: string }[] = [];
  if (process.env.GROQ_API_KEY) providers.push({ name: "groq", key: process.env.GROQ_API_KEY });
  if (process.env.OPENAI_API_KEY) providers.push({ name: "openai", key: process.env.OPENAI_API_KEY });
  if (process.env.GEMINI_API_KEY) providers.push({ name: "gemini", key: process.env.GEMINI_API_KEY });
  return providers;
}

async function callGroq(prompt: string, apiKey: string, systemPrompt: string): Promise<string> {
  const candidates = await groqModelCandidates(apiKey);
  let lastError: Error | null = null;
  const tried = new Set<string>();
  for (const model of candidates) {
    if (tried.has(model)) continue;
    tried.add(model);
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: prompt },
          ],
          temperature: 0.7,
          max_tokens: 8000,
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const err = new Error(`Groq ${res.status} (${model}): ${text.slice(0, 200)}`);
        // Dead/retired model -> try the next candidate; anything else -> give up here.
        if (res.status === 404 || /model_not_found|does not exist/i.test(text)) {
          lastError = err;
          continue;
        }
        throw err;
      }
      const json = await res.json();
      const content = json?.choices?.[0]?.message?.content;
      if (!content) throw new Error("Groq returned an empty response");
      return String(content);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "failed";
      if (/^Groq 404|model_not_found|does not exist/i.test(message)) {
        lastError = err instanceof Error ? err : new Error(message);
        continue;
      }
      throw err;
    }
  }
  throw lastError || new Error("Groq: no working model found");
}

async function callOpenAI(prompt: string, apiKey: string, systemPrompt: string): Promise<string> {
  const candidates = await openaiModelCandidates(apiKey);
  let lastError: Error | null = null;
  const tried = new Set<string>();
  for (const model of candidates) {
    if (tried.has(model)) continue;
    tried.add(model);
    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: prompt },
          ],
          temperature: 0.7,
          max_tokens: 8000,
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const err = new Error(`OpenAI ${res.status} (${model}): ${text.slice(0, 200)}`);
        if (res.status === 404 || /model_not_found|does not exist/i.test(text)) {
          lastError = err;
          continue;
        }
        throw err;
      }
      const json = await res.json();
      const content = json?.choices?.[0]?.message?.content;
      if (!content) throw new Error("OpenAI returned an empty response");
      return String(content);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "failed";
      if (/^OpenAI 404|model_not_found|does not exist/i.test(message)) {
        lastError = err instanceof Error ? err : new Error(message);
        continue;
      }
      throw err;
    }
  }
  throw lastError || new Error("OpenAI: no working model found");
}

async function callGemini(prompt: string, apiKey: string, systemPrompt: string): Promise<string> {
  const candidates = await geminiModelCandidates(apiKey);
  let lastError: Error | null = null;
  const tried = new Set<string>();
  for (const model of candidates) {
    if (tried.has(model)) continue;
    tried.add(model);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${SYSTEM_PROMPT}\n\n${prompt}` }] }],
            generationConfig: { temperature: 0.7, maxOutputTokens: 8000 },
          }),
        }
      );
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const err = new Error(`Gemini ${res.status} (${model}): ${text.slice(0, 200)}`);
        if (res.status === 404 || /not found|not available|no longer/i.test(text)) {
          lastError = err;
          continue;
        }
        throw err;
      }
      const json = await res.json();
      const content = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!content) throw new Error("Gemini returned an empty response");
      return String(content);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "failed";
      if (/^Gemini 404|not found|not available|no longer/i.test(message)) {
        lastError = err instanceof Error ? err : new Error(message);
        continue;
      }
      throw err;
    }
  }
  throw lastError || new Error("Gemini: no working model found");
}

/** Normalize a question stem for duplicate comparison */
function normStem(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Split a free-text topic field into a clean topic list (newline / comma / semicolon) */
function parseTopics(raw: string): string[] {
  const seen = new Set<string>();
  const topics: string[] = [];
  for (const piece of raw.split(/[\n,;]+/)) {
    const t = piece.trim().replace(/\s+/g, " ");
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    topics.push(t);
    if (topics.length >= MAX_TOPICS) break;
  }
  return topics;
}

/** Split n into chunks of <= size, e.g. 65 with size 10 -> [10,10,10,10,10,10,5] */
function chunkSizes(n: number, size: number = CHUNK_SIZE): number[] {
  const sizes: number[] = [];
  let left = n;
  while (left > 0) {
    sizes.push(Math.min(size, left));
    left -= size;
  }
  return sizes;
}

/** Run async workers over jobs with bounded concurrency (keeps provider rate limits happy) */
async function runPool<T>(jobs: (() => Promise<T>)[], concurrency: number): Promise<T[]> {
  const results: T[] = new Array(jobs.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= jobs.length) return;
      results[i] = await jobs[i]();
    }
  });
  await Promise.all(workers);
  return results;
}

function buildChunkPrompt(opts: {
  subject: string;
  classLevel: string;
  topics: string[];
  difficulty: string;
  count: number;
  batchNo: number;
  totalBatches: number;
  avoidStems: string[];
  schemeContext: string; // A30-B2 - AUTHORITATIVE school scheme of work ("" when none)
  calibration: string;   // A30-B2 - age/difficulty calibration block
}): string {
  const { subject, classLevel, topics, difficulty, count, batchNo, totalBatches, avoidStems, schemeContext, calibration } = opts;

  // A38 - stage-aware difficulty guide: JAMB/WAEC wording is only correct for
  // senior classes. Junior/primary classes are calibrated to their own exams
  // (BECE / common entrance) so "Medium" no longer means senior standard.
  const stage = parseClassLevel(classLevel).stage;
  const difficultyGuide =
    stage === "junior"
      ? difficulty === "Easy"
        ? "Easy = direct recall of what was taught in class, single-step."
        : difficulty === "Hard"
          ? "Hard = confident JSS level: two-step questions on taught topics, still BECE-bounded."
          : "Medium = solid JSS class-test standard (BECE preparation), NOT JAMB/WAEC standard."
      : stage === "primary" || stage === "nursery"
        ? difficulty === "Easy"
          ? "Easy = direct recall with very familiar examples."
          : difficulty === "Hard"
            ? "Hard = slightly less familiar examples, same simple wording."
            : "Medium = simple understanding questions with everyday examples."
        : difficulty === "Easy"
          ? "Easy = direct recall and single-step questions."
          : difficulty === "Hard"
            ? "Hard = multi-step reasoning, calculation or analysis."
            : "Medium = application and understanding, the typical JAMB/WAEC standard.";

  const topicBlock =
    topics.length === 1
      ? `TOPIC: ${topics[0]}`
      : `TOPICS (spread the ${count} questions across ALL of these as evenly as possible):\n${topics.map((t, i) => `${i + 1}. ${t}`).join("\n")}`;

  const batchBlock =
    totalBatches > 1
      ? `\nBATCH ${batchNo} OF ${totalBatches} - other batches cover the same subject; explore fresh angles, examples and sub-skills so the batches never overlap.`
      : "";

  const avoidBlock =
    avoidStems.length > 0
      ? `\nEXISTING QUESTIONS ALREADY IN THE SCHOOL'S QUESTION BANK - do NOT repeat any of these, and do NOT write a reworded copy, the same calculation with different numbers, or a trivially similar variant of any of them:
 ${avoidStems.map((s, i) => `${i + 1}. ${s}`).join("\n")}`
      : "";

  return `Write ${count} ORIGINAL multiple-choice questions.

SUBJECT: ${subject}
CLASS LEVEL: ${classLevel || "Senior Secondary"}
 ${topicBlock}${schemeContext ? `\n\n${schemeContext}` : ""}
DIFFICULTY: ${difficulty} - ${difficultyGuide}
 ${calibration}${batchBlock}${avoidBlock}

STRICT RULES:
1. Questions must be ORIGINAL - never reproduce real JAMB/WAEC/NECO past questions.
2. Align content with the NERDC Nigerian curriculum for this subject and class level.${schemeContext ? "\n   Where the OFFICIAL SCHEME OF WORK above is present, it is AUTHORITATIVE - every question must come from its topics, and it overrides general curriculum assumptions." : ""}
3. Each question has exactly 4 options and exactly ONE correct answer.
4. Distractors must be plausible and based on common student mistakes.
5. Never use "All of the above" or "None of the above" as an option.
6. Vary the position of the correct answer across A, B, C, D.
7. Keep mathematical expressions plain-text friendly (e.g. x^2, 3/4, sqrt(2)).
8. Add a short explanation (1-2 sentences) for each question.
9. Cover different aspects of the topic(s) - definitions, calculations, application, interpretation, comparison.
10. None of your questions may duplicate or closely paraphrase any question in the EXISTING list above.

OUTPUT FORMAT - respond with ONLY a valid JSON array, no markdown fences, no commentary:
[
  {"text": "question stem", "options": ["option A", "option B", "option C", "option D"], "correctAnswer": "A", "explanation": "why this is correct"}
]`;
}

interface GenQuestion {
  text: string;
  type: "MCQ" | "THEORY";
  options: string[];
  correctIndex: number;
  marks: number;
  explanation: string;
  modelAnswer?: string; // A34 - THEORY marking guide (teacher only)
  diagram?: string; // A36 - description of the diagram to draw (empty when not a diagram question)
}

// Extract a JSON array from an AI reply. Tolerates markdown fences and prose,
// and salvages complete objects from a truncated array (token limit hit).
function extractJsonArray(text: string): unknown[] {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("AI response did not contain a JSON array");
  }
  const slice = cleaned.slice(start, end + 1);

  try {
    const parsed = JSON.parse(slice);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // fall through to salvage
  }

  // Salvage complete top-level objects from the FULL text - a truncated array
  // often loses its closing "]" mid-object, so the bracket slice is not enough.
  const objects: unknown[] = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let objStart = -1;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === "{") {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && objStart !== -1) {
        try { objects.push(JSON.parse(cleaned.slice(objStart, i + 1))); } catch { /* skip broken object */ }
        objStart = -1;
      }
    }
  }
  if (objects.length === 0) throw new Error("Could not parse any questions from the AI response");
  return objects;
}

const BANNED_OPTION = /^(all|none)\s+of\s+the\s+above$/i;

function normalizeQuestions(items: unknown[]): { questions: GenQuestion[]; skipped: number } {
  const questions: GenQuestion[] = [];
  let skipped = 0;
  for (const item of items) {
    const q = item as {
      text?: unknown;
      options?: unknown;
      correctAnswer?: unknown;
      correctIndex?: unknown;
      explanation?: unknown;
      diagram?: unknown; // A36 - description of the diagram to draw (when requested)
    };
    const text = String(q?.text ?? "").trim();
    const options = Array.isArray(q?.options)
      ? q.options.map((o) => String(o ?? "").trim()).filter(Boolean).slice(0, 4)
      : [];

    let idx = -1;
    const ca = String(q?.correctAnswer ?? "").trim().toUpperCase();
    if (/^[A-D]$/.test(ca)) idx = ca.charCodeAt(0) - 65;
    else if (Number.isInteger(q?.correctIndex)) idx = Number(q?.correctIndex);

    if (
      !text ||
      options.length < 2 ||
      options.some((o) => BANNED_OPTION.test(o)) ||
      !Number.isInteger(idx) ||
      idx < 0 ||
      idx >= options.length
    ) {
      skipped++;
      continue;
    }

    questions.push({
      text,
      type: "MCQ",
      options,
      correctIndex: idx,
      marks: 1,
      explanation: String(q?.explanation ?? "").trim(),
      diagram: String(q?.diagram ?? "").trim(), // A36
    });
  }
  return { questions, skipped };
}

// A34 - THEORY (Paper 2 style) prompt: WAEC/NECO essay questions, each with a
// marking guide and realistic marks. Shares the same context blocks
// (topics / scheme of work / calibration / anti-repeat) as the objective prompt.
function buildTheoryChunkPrompt(opts: {
  subject: string;
  classLevel: string;
  topics: string[];
  difficulty: string;
  count: number;
  batchNo: number;
  totalBatches: number;
  avoidStems: string[];
  schemeContext: string;
  calibration: string;
}): string {
  const { subject, classLevel, topics, difficulty, count, batchNo, totalBatches, avoidStems, schemeContext, calibration } = opts;

  // A38 - stage-aware difficulty guide (matches the objective prompt)
  const stage = parseClassLevel(classLevel).stage;
  const difficultyGuide =
    stage === "junior"
      ? difficulty === "Easy"
        ? "Easy = direct recall - define, state or list style questions from the taught lessons."
        : difficulty === "Hard"
          ? "Hard = confident JSS level: structured questions on taught topics, still BECE-bounded."
          : "Medium = solid JSS class-test standard (BECE preparation), NOT WAEC/NECO senior standard."
      : stage === "primary" || stage === "nursery"
        ? difficulty === "Easy"
          ? "Easy = direct recall - name, list or match style questions."
          : difficulty === "Hard"
            ? "Hard = slightly longer answers, same simple wording."
            : "Medium = short simple answers in the pupil's own words."
        : difficulty === "Easy"
          ? "Easy = direct recall - define, state or list style questions."
          : difficulty === "Hard"
            ? "Hard = multi-part analysis, evaluation and extended calculation."
            : "Medium = the typical WAEC/NECO Paper 2 standard.";

  const topicBlock =
    topics.length === 1
      ? `TOPIC: ${topics[0]}`
      : `TOPICS (spread the ${count} questions across ALL of these as evenly as possible):\n${topics.map((t, i) => `${i + 1}. ${t}`).join("\n")}`;

  const batchBlock =
    totalBatches > 1
      ? `\nBATCH ${batchNo} OF ${totalBatches} - other batches cover the same subject; explore fresh angles, examples and sub-skills so the batches never overlap.`
      : "";

  const avoidBlock =
    avoidStems.length > 0
      ? `\nEXISTING QUESTIONS ALREADY IN THE SCHOOL'S QUESTION BANK - do NOT repeat any of these, and do NOT write a reworded copy, the same calculation with different numbers, or a trivially similar variant of any of them:\n${avoidStems.map((s, i) => `${i + 1}. ${s}`).join("\n")}`
      : "";

  return `Write ${count} ORIGINAL theory questions (exam Paper 2 / essay style).

SUBJECT: ${subject}
CLASS LEVEL: ${classLevel || "as stated in the AGE & DIFFICULTY CALIBRATION below"}
 ${topicBlock}${schemeContext ? `\n\n${schemeContext}` : ""}
DIFFICULTY: ${difficulty} - ${difficultyGuide}
 ${calibration}${batchBlock}${avoidBlock}

STRICT RULES:
1. Questions must be ORIGINAL - never reproduce real JAMB/WAEC/NECO past questions.
2. Align content with the NERDC Nigerian curriculum for this subject and class level.${schemeContext ? "\n   Where the OFFICIAL SCHEME OF WORK above is present, it is AUTHORITATIVE - every question must come from its topics, and it overrides general curriculum assumptions." : ""}
3. Each question may use short sub-parts written as (a), (b), (c) where that is natural for the subject.
4. Every question MUST include a MARKING GUIDE: the key points a complete correct answer must contain, written as short points separated by semicolons (2-8 points).
5. Assign realistic marks to each question (2 to 15 total; when a question has sub-parts the marks cover all the parts together). Nigerian school standards: short answer 2-5 marks, structured/essay 6-15 marks.
6. Keep mathematical expressions plain-text friendly (e.g. x^2, 3/4, sqrt(2)).
7. None of your questions may duplicate or closely paraphrase any question in the EXISTING list above.

OUTPUT FORMAT - respond with ONLY a valid JSON array, no markdown fences, no commentary:
[
  {"text": "full question stem including any (a), (b) sub-parts", "modelAnswer": "marking guide point 1; point 2; point 3", "marks": 10}
]`;
}

// A34 - validate theory questions from the AI: text + marking guide required,
// marks clamped to 1..60 (default 5 when missing or silly).
function normalizeTheoryQuestions(items: unknown[]): { questions: GenQuestion[]; skipped: number } {
  const questions: GenQuestion[] = [];
  let skipped = 0;
  for (const item of items) {
    const q = item as {
      text?: unknown;
      modelAnswer?: unknown;
      answer?: unknown;
      marks?: unknown;
      diagram?: unknown; // A36 - description of the diagram to draw (when requested)
    };
    const text = String(q?.text ?? "").trim();
    const modelAnswer = String(q?.modelAnswer ?? q?.answer ?? "").trim();
    const marksRaw = Number(q?.marks);
    const marks = Number.isFinite(marksRaw) && marksRaw >= 1
      ? Math.min(60, Math.round(marksRaw))
      : 5;

    if (!text || !modelAnswer) {
      skipped++;
      continue;
    }

    questions.push({
      text,
      type: "THEORY",
      options: [],
      correctIndex: -1,
      marks,
      explanation: "",
      modelAnswer,
      diagram: String(q?.diagram ?? "").trim(), // A36
    });
  }
  return { questions, skipped };
}

// A36 - per-chunk instruction for DIAGRAM-BASED questions. The AI cannot draw
// images, so a diagram question is a normal question whose stem references a
// diagram ("The diagram below shows ...") plus a "diagram" field describing
// exactly what the school should draw or paste. The teacher attaches the real
// image on the question afterwards (Edit -> image upload) and it shows on the
// printed paper automatically.
function diagramChunkBlock(diagrams: string, chunkQType: "objective" | "theory", count: number): string {
  const wantHere =
    diagrams === "both" ||
    (diagrams === "objective" && chunkQType === "objective") ||
    (diagrams === "theory" && chunkQType === "theory");
  if (!wantHere) return "";
  const howMany = Math.max(1, Math.min(count, Math.round(count / 3)));
  return `\n\nDIAGRAM QUESTIONS: exactly ${howMany} of the ${count} question(s) in this batch must be DIAGRAM-BASED (like WAEC/JAMB questions that say "The diagram below shows ..." or "Using the figure above ...").
For EACH diagram-based question add a "diagram" field to its JSON object: a short, precise description of the diagram the school should draw or paste (shapes, labels, measurements) - e.g. "labelled right-angled triangle, base 6 cm, height 8 cm, hypotenuse marked x".
Rules: the diagram must be simple enough to draw on a whiteboard or in Word; the question text MUST reference the diagram ("The diagram below shows ..."); the answer must depend on the diagram itself. All other questions must NOT use diagrams.
JSON shapes - objective: {"text": "The diagram below shows ...", "diagram": "what to draw", "options": [...], "correctAnswer": "B", "explanation": "..."} | theory: {"text": "The diagram below shows ...", "diagram": "what to draw", "modelAnswer": "point 1; point 2", "marks": 8}.`;
}

// GET - self-check (A26). Open /api/cbt/questions/generate in a browser:
// shows the live version AND which AI providers are configured (no keys leaked).
export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      version: "QGEN-A36",
      qTypes: ["both", "objective", "theory"],
      bothSplit: "teacher-defined objCount + theoryCount (fallback 60% objective + 40% theory, min 1 theory)",
      diagrams: "none | objective | theory | both - diagram-based questions return a 'diagram' field describing what the school should draw or paste",
      message: "CBT AI question generation endpoint live. Client must POST a JSON body.",
      providers: resolveProvider().map((p) => p.name),
      dailyLimit: DAILY_LIMIT,
      maxPerBatch: MAX_PER_BATCH,
      chunkSize: CHUNK_SIZE,
      topicsCap: MAX_TOPICS,
      antiRepeat: "bank stems are passed to every AI call and results are deduped against the bank",
      schemeOfWork: "topics may come from the school's Scheme of Work (api/scheme-of-work); every prompt is age-calibrated to the class level",
    },
    { headers: { "cache-control": "no-store" } }
  );
}

export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    if (!tenantId) return jsonError("Tenant ID required", 400);

    const user = userId ? await db.user.findFirst({ where: { id: userId, tenantId } }) : null;
    if (!user || !isStaffRole(user.role)) return jsonError("Access denied", 403);

    const body = await request.json();
    const subject = String(body?.subject ?? "").trim();
    const classLevel = String(body?.class ?? "").trim();
    const topicRaw = String(body?.topic ?? "").trim();
    const difficultyRaw = String(body?.difficulty ?? "Medium").trim();
    const difficulty = ["Easy", "Medium", "Hard"].includes(difficultyRaw) ? difficultyRaw : "Medium";
    const count = Math.max(1, Math.min(MAX_PER_BATCH, parseInt(String(body?.count ?? "10"), 10) || 10));

    // A35 - question type to generate: "both" (default: objective + theory in
    // one batch), "objective" (MCQs only) or "theory" (Paper 2 style only)
    const qTypeRaw = String(body?.qType ?? "both").trim().toLowerCase();
    const qType = ["objective", "theory", "both"].includes(qTypeRaw) ? qTypeRaw : "both";

    // A36 - custom split: when qType is "both" the teacher picks the EXACT
    // number of objective AND theory questions (objCount / theoryCount).
    // Missing or all-zero counts fall back to the 60/40 auto split.
    const objCountRaw = parseInt(String(body?.objCount ?? ""), 10);
    const theoryCountRaw = parseInt(String(body?.theoryCount ?? ""), 10);
    const hasCustomSplit =
      Number.isFinite(objCountRaw) && Number.isFinite(theoryCountRaw) &&
      (objCountRaw > 0 || theoryCountRaw > 0);

    // A36 - diagram-based questions: "none" (default) | "objective" | "theory" | "both"
    const diagramsRaw = String(body?.diagrams ?? "none").trim().toLowerCase();
    const diagrams = ["none", "objective", "theory", "both"].includes(diagramsRaw) ? diagramsRaw : "none";

    if (!subject) return jsonError("Subject is required");

    // -- A30-B2 - Scheme of Work (AUTHORITATIVE syllabus) --------------------
    // Loaded for the subject + class. Used two ways:
    //   1. when the teacher left the topic box empty, the scheme's topics
    //      become the topic list;
    //   2. the full scheme is always attached to every AI call as an
    //      authoritative block the AI must obey.
    let topics = parseTopics(topicRaw);
    let schemeContext = "";
    if (classLevel) {
      const schemeRows = await db.schemeOfWork.findMany({
        where: {
          tenantId,
          subject: { equals: subject, mode: "insensitive" },
          class: { equals: classLevel, mode: "insensitive" },
        },
        select: { week: true, topic: true, content: true, term: true },
        orderBy: [{ createdAt: "asc" }],
        take: 40,
      }).catch(() => []);

      if (schemeRows.length > 0) {
        schemeContext = schemeBlock(schemeRows as SchemeEntryLite[]);
        if (topics.length === 0) {
          topics = Array.from(
            new Set(
              schemeRows
                .map((r) => (r.topic || "").trim())
                .filter(Boolean)
                .map((t) => (t.length > 120 ? `${t.slice(0, 120)}...` : t))
            )
          ).slice(0, MAX_TOPICS);
        }
      }
    }

    if (topics.length === 0) {
      return jsonError(
        classLevel
          ? "Enter at least one topic (one per line, or comma-separated) - or add a Scheme of Work for this subject & class first (AI Assistant -> Scheme of Work)"
          : "Enter at least one topic (one per line, or comma-separated)"
      );
    }

    const providers = resolveProvider();
    if (providers.length === 0) {
      return jsonError(
        "No AI provider configured. Add GROQ_API_KEY (free key at console.groq.com), OPENAI_API_KEY, or GEMINI_API_KEY to your .env file and restart the server.",
        400
      );
    }

    // Per-teacher daily limit (separate counter from lesson-plan "generate")
    const bucketId = user.teacherId || userId;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const used = await db.teacherActivity.count({
      where: { tenantId, teacherId: bucketId, action: "generate_questions", createdAt: { gte: start } },
    });
    if (used >= DAILY_LIMIT) {
      return jsonError(`Daily limit of ${DAILY_LIMIT} AI question batches reached. Try again tomorrow.`, 429);
    }

    // -- Anti-repeat memory: recent stems already in the bank for this subject --
    const bankRows = await db.cbtQuestion.findMany({
      where: { tenantId, subject, ...(classLevel ? { class: classLevel } : {}) },
      select: { text: true },
      orderBy: { createdAt: "desc" },
      take: BANK_STEMS_FETCH,
    });
    const bankSet = new Set<string>(bankRows.map((r) => normStem(r.text)));
    const promptStems = bankRows
      .slice(0, BANK_STEMS_PROMPT)
      .map((r) => (r.text.length > STEM_CLIP ? `${r.text.slice(0, STEM_CLIP)}...` : r.text));

    // A35/A36 - build the type plan: "both" honours a teacher-defined split
    // (objCount / theoryCount) and falls back to 60% objective / 40% theory
    // (min 1 theory when count allows) so one click covers Section A + B.
    const plans: { qType: "objective" | "theory"; count: number }[] =
      qType === "objective"
        ? [{ qType: "objective", count }]
        : qType === "theory"
          ? [{ qType: "theory", count }]
          : hasCustomSplit
            ? (() => {
              const obj = Math.max(0, Math.min(MAX_PER_BATCH, objCountRaw));
              const th = Math.max(0, Math.min(MAX_PER_BATCH - obj, theoryCountRaw));
              return [
                ...(obj > 0 ? [{ qType: "objective" as const, count: obj }] : []),
                ...(th > 0 ? [{ qType: "theory" as const, count: th }] : []),
              ];
            })()
            : (() => {
              const objCount = Math.max(1, Math.round(count * 0.6));
              const theoryCount = Math.max(count - objCount, count >= 2 ? 1 : 0);
              return [
                { qType: "objective" as const, count: objCount },
                { qType: "theory" as const, count: theoryCount },
              ];
            })();

    // Chunked generation (A34: theory chunks are 5 - marking guides are long)
    const sizes: number[] = [];
    const chunkTypes: ("objective" | "theory")[] = [];
    for (const plan of plans) {
      for (const s of chunkSizes(plan.count, plan.qType === "theory" ? 5 : CHUNK_SIZE)) {
        sizes.push(s);
        chunkTypes.push(plan.qType);
      }
    }
    const totalBatches = sizes.length;

    // A30-B2 - age & difficulty calibration attached to EVERY AI call
    const calibration = difficultyCalibration(classLevel, difficulty);
    // A38 - the system prompt is matched to the class stage (junior/primary
    // classes no longer get a JAMB/WAEC-standard writer persona)
    const systemPrompt = systemPromptFor(classLevel);

    // Topic assignment: with at least as many topics as batches, each batch
    // focuses on ONE topic (round-robin) so parallel batches never share a
    // topic; otherwise every batch gets the whole list.
    const perBatchTopics: string[][] =
      topics.length >= totalBatches
        ? sizes.map((_, i) => [topics[i % topics.length]])
        : sizes.map(() => topics);

    const seen = new Set<string>(bankSet); // normalized stems to dedupe against
    const questions: GenQuestion[] = [];
    let skipped = 0;
    let duplicates = 0;
    const failures: string[] = [];

    const jobs = sizes.map((chunkCount, i) => async (): Promise<void> => {
      const promptOpts = {
        subject,
        classLevel,
        topics: perBatchTopics[i],
        difficulty,
        count: chunkCount,
        batchNo: i + 1,
        totalBatches,
        avoidStems: promptStems,
        schemeContext,
        calibration,
      };
      // A34/A35 - theory chunks use the Paper 2 style prompt; A36 - the
      // optional diagram-question instruction is appended per chunk type
      const chunkQType = chunkTypes[i];
      const basePrompt = chunkQType === "theory" ? buildTheoryChunkPrompt(promptOpts) : buildChunkPrompt(promptOpts);
      const prompt = basePrompt + diagramChunkBlock(diagrams, chunkQType, chunkCount);

      let rawText = "";
      const attempts: string[] = [];
      for (const provider of providers) {
        try {
          if (provider.name === "groq") rawText = await callGroq(prompt, provider.key, systemPrompt);
          else if (provider.name === "openai") rawText = await callOpenAI(prompt, provider.key, systemPrompt);
          else rawText = await callGemini(prompt, provider.key, systemPrompt);
          break;
        } catch (err: unknown) {
          attempts.push(`${provider.name}: ${err instanceof Error ? err.message : "failed"}`);
        }
      }
      if (!rawText) {
        failures.push(`batch ${i + 1} - ${attempts.slice(0, 2).join(" | ")}`);
        return;
      }

      try {
        const items = extractJsonArray(rawText);
        const norm = chunkQType === "theory" ? normalizeTheoryQuestions(items) : normalizeQuestions(items);
        skipped += norm.skipped;
        for (const q of norm.questions) {
          const key = normStem(q.text);
          if (seen.has(key)) { duplicates++; continue; }
          seen.add(key);
          questions.push(q);
        }
      } catch (err: unknown) {
        failures.push(`batch ${i + 1} - ${err instanceof Error ? err.message : "parse failed"}`);
      }
    });

    await runPool(jobs, CONCURRENCY);

    if (questions.length === 0) {
      if (duplicates > 0 && failures.length === 0) {
        return jsonError(
          `The AI only produced questions that already exist in your bank (${duplicates} duplicates were dropped). Try different topics or a higher difficulty.`,
          502
        );
      }
      return jsonError(
        `Generation failed. ${failures.slice(0, 3).join(" | ") || "The AI response did not contain usable questions - try again."}`,
        502
      );
    }

    // A35 - tidy review order: objective questions first (Section A), theory
    // after (Section B)
    const ordered = [
      ...questions.filter((q) => q.type === "MCQ"),
      ...questions.filter((q) => q.type === "THEORY"),
    ];

    const remaining = Math.max(0, DAILY_LIMIT - used - 1);

    // Track usage (non-critical on failure)
    try {
      await db.teacherActivity.create({
        data: {
          tenantId,
          teacherId: bucketId,
          action: "generate_questions",
          points: 1,
          details: `AI generated ${questions.length} ${difficulty} ${qType === "both" ? "mixed (objective + theory)" : qType} ${subject} questions in ${totalBatches} batch(es) on ${topics.length} topic(s): ${topics.slice(0, 3).join(", ")}${topics.length > 3 ? "..." : ""}`,
        },
      });
    } catch {
      // tracking failure is non-critical
    }

    const partialNote = failures.length > 0 ? ` - ${failures.length} of ${totalBatches} AI batch(es) failed, results may be fewer than requested` : "";
    const dupNote = duplicates > 0 ? ` - ${duplicates} duplicate(s) dropped` : "";

    return NextResponse.json(
      {
        success: true,
        data: {
          questions: ordered,
          provider: providers[0]?.name || "",
          skipped,
          duplicates,
          topics: topics.length,
          batches: totalBatches,
          failedBatches: failures.length,
          remaining,
          limit: DAILY_LIMIT,
        },
        message: `Generated ${questions.length} question(s) from ${topics.length} topic(s)${dupNote}${partialNote}`,
      },
      { headers: { "cache-control": "no-store" } }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    return NextResponse.json({ success: false, message: `Generation failed: ${message}` }, { status: 500 });
  }
}