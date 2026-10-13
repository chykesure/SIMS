// src/app/api/cbt/questions/generate/route.ts
// CBT Question Bank — AI-generated ORIGINAL practice questions (JAMB/WAEC style)
// A22: provider chain identical to the teacher AI portal (Groq → OpenAI → Gemini),
// per-teacher daily limit via teacherActivity, questions returned for preview —
// saving reuses the existing /api/cbt/questions/import endpoint.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTenantId, getUserId, isStaffRole, jsonError } from "@/lib/cbt";
import { groqModelCandidates, openaiModelCandidates, geminiModelCandidates } from "@/lib/ai-models";

const DAILY_LIMIT = parseInt(process.env.TEACHER_DAILY_AI_LIMIT || process.env.AI_DAILY_LIMIT || "20", 10);
const MAX_PER_BATCH = 20;

const SYSTEM_PROMPT =
    "You are an expert Nigerian exam question writer for JAMB and WAEC style tests. " +
    "You write ORIGINAL questions aligned with the NERDC curriculum. " +
    "Always respond with pure valid JSON only — no markdown fences, no commentary.";

function resolveProvider(): { name: string; key: string }[] {
    const providers: { name: string; key: string }[] = [];
    if (process.env.GROQ_API_KEY) providers.push({ name: "groq", key: process.env.GROQ_API_KEY });
    if (process.env.OPENAI_API_KEY) providers.push({ name: "openai", key: process.env.OPENAI_API_KEY });
    if (process.env.GEMINI_API_KEY) providers.push({ name: "gemini", key: process.env.GEMINI_API_KEY });
    return providers;
}

async function callGroq(prompt: string, apiKey: string): Promise<string> {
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
                // Dead/retired model → try the next candidate; anything else → give up here.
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

async function callOpenAI(prompt: string, apiKey: string): Promise<string> {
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
                    max_tokens: 4000,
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

async function callGemini(prompt: string, apiKey: string): Promise<string> {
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

function buildQuestionPrompt(
    subject: string,
    classLevel: string,
    topic: string,
    difficulty: string,
    count: number
): string {
    const difficultyGuide =
        difficulty === "Easy"
            ? "Easy = direct recall and single-step questions."
            : difficulty === "Hard"
                ? "Hard = multi-step reasoning, calculation or analysis."
                : "Medium = application and understanding, the typical JAMB/WAEC standard.";

    return `Write ${count} ORIGINAL multiple-choice questions.

SUBJECT: ${subject}
CLASS LEVEL: ${classLevel || "Senior Secondary"}
TOPIC: ${topic}
DIFFICULTY: ${difficulty} — ${difficultyGuide}

STRICT RULES:
1. Questions must be ORIGINAL — never reproduce real JAMB/WAEC/NECO past questions.
2. Align content with the NERDC Nigerian curriculum for this subject and class level.
3. Each question has exactly 4 options and exactly ONE correct answer.
4. Distractors must be plausible and based on common student mistakes.
5. Never use "All of the above" or "None of the above" as an option.
6. Vary the position of the correct answer across A, B, C, D.
7. Keep mathematical expressions plain-text friendly (e.g. x^2, 3/4, sqrt(2)).
8. Add a short explanation (1-2 sentences) for each question.
9. Cover different aspects of the topic where possible.

OUTPUT FORMAT — respond with ONLY a valid JSON array, no markdown fences, no commentary:
[
  {"text": "question stem", "options": ["option A", "option B", "option C", "option D"], "correctAnswer": "A", "explanation": "why this is correct"}
]`;
}

interface GenQuestion {
    text: string;
    type: "MCQ";
    options: string[];
    correctIndex: number;
    marks: number;
    explanation: string;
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

    // Salvage complete top-level objects from the FULL text — a truncated array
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
        });
    }
    return { questions, skipped };
}

// GET — self-check (A22). Open /api/cbt/questions/generate in a browser:
// shows the live version AND which AI providers are configured (no keys leaked).
export async function GET() {
    return NextResponse.json(
        {
            ok: true,
            version: "QGEN-A24",
            message: "CBT AI question generation endpoint live. Client must POST a JSON body.",
            providers: resolveProvider().map((p) => p.name),
            dailyLimit: DAILY_LIMIT,
            maxPerBatch: MAX_PER_BATCH,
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
        const topic = String(body?.topic ?? "").trim();
        const difficultyRaw = String(body?.difficulty ?? "Medium").trim();
        const difficulty = ["Easy", "Medium", "Hard"].includes(difficultyRaw) ? difficultyRaw : "Medium";
        const count = Math.max(1, Math.min(MAX_PER_BATCH, parseInt(String(body?.count ?? "10"), 10) || 10));

        if (!subject) return jsonError("Subject is required");
        if (!topic) return jsonError("Topic is required");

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

        const prompt = buildQuestionPrompt(subject, classLevel, topic, difficulty, count);

        let rawText = "";
        let providerUsed = "";
        const attempts: string[] = [];
        for (const provider of providers) {
            try {
                if (provider.name === "groq") rawText = await callGroq(prompt, provider.key);
                else if (provider.name === "openai") rawText = await callOpenAI(prompt, provider.key);
                else rawText = await callGemini(prompt, provider.key);
                providerUsed = provider.name;
                break;
            } catch (err: unknown) {
                attempts.push(`${provider.name}: ${err instanceof Error ? err.message : "failed"}`);
            }
        }
        if (!rawText) {
            return jsonError(`All AI providers failed. ${attempts.slice(0, 3).join(" | ")}`, 502);
        }

        const items = extractJsonArray(rawText);
        const { questions, skipped } = normalizeQuestions(items);
        if (questions.length === 0) {
            return jsonError("The AI response did not contain usable questions. Try generating again.", 502);
        }

        const remaining = Math.max(0, DAILY_LIMIT - used - 1);

        // Track usage (non-critical on failure)
        try {
            await db.teacherActivity.create({
                data: {
                    tenantId,
                    teacherId: bucketId,
                    action: "generate_questions",
                    points: 1,
                    details: `AI generated ${questions.length} ${difficulty} ${subject} questions on "${topic}"`,
                },
            });
        } catch {
            // tracking failure is non-critical
        }

        return NextResponse.json(
            {
                success: true,
                data: { questions, provider: providerUsed, skipped, remaining, limit: DAILY_LIMIT },
                message: `Generated ${questions.length} question(s) with ${providerUsed}${skipped ? ` — ${skipped} unusable row(s) dropped` : ""}`,
            },
            { headers: { "cache-control": "no-store" } }
        );
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Unknown error occurred";
        return NextResponse.json({ success: false, message: `Generation failed: ${message}` }, { status: 500 });
    }
}