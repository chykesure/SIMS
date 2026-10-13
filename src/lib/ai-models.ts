// src/lib/ai-models.ts
// Self-healing AI model IDs — shared by every AI feature (CBT question
// generation, lesson notes, syllabus).
//
// WHY: AI providers retire model names constantly. Hardcoded ids eventually
// die with 404 "model_not_found" (this already happened with Groq's
// llama-3.3-70b-versatile and Gemini's gemini-2.0-flash).
//
// HOW: before calling a provider we ask ITS OWN catalogue endpoint for the
// list of live models, pick the best chat model by preference rules, and
// cache the winner in-process for 10 minutes so normal requests stay fast.
// If discovery fails (network hiccup, key restriction), we fall back to a
// candidate list — the caller retries candidates until one works.

const CACHE_TTL_MS = 10 * 60 * 1000;

function discoverySignal(): AbortSignal | undefined {
  try {
    return AbortSignal.timeout(8000);
  } catch {
    return undefined; // very old runtimes
  }
}

// ────────────────────────────── GROQ ──────────────────────────────

// Skip non-chat models (audio, TTS, safety, embeddings…)
const GROQ_EXCLUDE = /whisper|tts|guard|embed|playai|distil|speculative|safety|prompt-/i;

// Best first: big general instruct models, then smaller safe bets.
const GROQ_PREFER: RegExp[] = [
  /llama-3\.3-70b/i,
  /gpt-oss-120b/i,
  /llama-4-maverick/i,
  /llama-4-scout/i,
  /-70b/i,
  /qwen3?/i,
  /kimi/i,
  /8b/i,
];

// Used only if the catalogue itself cannot be fetched.
const GROQ_FALLBACKS = [
  "llama-3.3-70b-versatile",
  "openai/gpt-oss-120b",
  "meta-llama/llama-4-maverick-17b-128e-instruct",
  "llama-3.1-8b-instant",
];

let groqWinner: { model: string; at: number } | null = null;

async function discoverGroq(apiKey: string): Promise<string | null> {
  try {
    const res = await fetch("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: discoverySignal(),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const ids: string[] = (json?.data ?? [])
      .map((m: { id?: unknown }) => String(m?.id ?? ""))
      .filter((id: string) => id && !GROQ_EXCLUDE.test(id));
    for (const rule of GROQ_PREFER) {
      const hit = ids.find((id) => rule.test(id));
      if (hit) return hit;
    }
    return ids[0] || null;
  } catch {
    return null;
  }
}

export async function pickGroqModel(apiKey: string): Promise<string> {
  if (groqWinner && Date.now() - groqWinner.at < CACHE_TTL_MS) return groqWinner.model;
  const model = await discoverGroq(apiKey);
  if (model) {
    groqWinner = { model, at: Date.now() };
    return model;
  }
  return GROQ_FALLBACKS[0];
}

// Full candidate list for callers that retry on 404 (winner first).
export async function groqModelCandidates(apiKey: string): Promise<string[]> {
  const head = await pickGroqModel(apiKey);
  return Array.from(new Set([head, ...GROQ_FALLBACKS]));
}

// ───────────────────────────── OPENAI ─────────────────────────────

const OPENAI_EXCLUDE =
  /whisper|tts|dall-e|embed|moderation|babbage|davinci|audio|realtime|transcri|image|video|search|computer-use/i;

// Cheap first — school app, no need for frontier models.
const OPENAI_PREFER = [
  "gpt-4o-mini",
  "gpt-4.1-mini",
  "gpt-4.1-nano",
  "gpt-4o",
  "gpt-4.1",
  "gpt-3.5-turbo",
];

const OPENAI_FALLBACKS = ["gpt-4o-mini", "gpt-3.5-turbo"];

let openaiWinner: { model: string; at: number } | null = null;

async function discoverOpenAI(apiKey: string): Promise<string | null> {
  try {
    const res = await fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: discoverySignal(),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const ids: string[] = (json?.data ?? [])
      .map((m: { id?: unknown }) => String(m?.id ?? ""))
      .filter((id: string) => id && !OPENAI_EXCLUDE.test(id));
    for (const prefer of OPENAI_PREFER) {
      if (ids.includes(prefer)) return prefer;
    }
    return ids[0] || null;
  } catch {
    return null;
  }
}

export async function pickOpenAIModel(apiKey: string): Promise<string> {
  if (openaiWinner && Date.now() - openaiWinner.at < CACHE_TTL_MS) return openaiWinner.model;
  const model = await discoverOpenAI(apiKey);
  if (model) {
    openaiWinner = { model, at: Date.now() };
    return model;
  }
  return OPENAI_FALLBACKS[0];
}

export async function openaiModelCandidates(apiKey: string): Promise<string[]> {
  const head = await pickOpenAIModel(apiKey);
  return Array.from(new Set([head, ...OPENAI_FALLBACKS]));
}

// ───────────────────────────── GEMINI ─────────────────────────────

const GEMINI_EXCLUDE = /-exp|thinking|lite|8b|tts|image|audio|embedding|aqa|live|native/i;

function geminiVersion(name: string): number {
  const m = name.match(/gemini-(\d+)(?:\.(\d+))?/);
  if (!m) return 0;
  return parseInt(m[1], 10) + (m[2] ? parseInt(m[2], 10) / 10 : 0);
}

const GEMINI_FALLBACKS = ["models/gemini-3.8-flash", "models/gemini-2.5-flash"];

let geminiWinner: { model: string; at: number } | null = null;

async function discoverGemini(apiKey: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}&pageSize=200`,
      { signal: discoverySignal() }
    );
    if (!res.ok) return null;
    const json = await res.json();
    const candidates: string[] = (json?.models ?? [])
      .map((m: { name?: unknown; supportedGenerationMethods?: unknown }) => ({
        name: String(m?.name ?? ""),
        methods: Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods.map(String) : [],
      }))
      .filter(
        (m: { name: string; methods: string[] }) =>
          m.name &&
          m.methods.includes("generateContent") &&
          /flash/i.test(m.name) &&
          !GEMINI_EXCLUDE.test(m.name)
      )
      .map((m: { name: string }) => m.name);

    if (candidates.length === 0) return null;
    // Newest stable flash model wins (e.g. gemini-3.8-flash beats 2.5-flash).
    candidates.sort((a, b) => geminiVersion(b) - geminiVersion(a));
    return candidates[0];
  } catch {
    return null;
  }
}

export async function pickGeminiModel(apiKey: string): Promise<string> {
  if (geminiWinner && Date.now() - geminiWinner.at < CACHE_TTL_MS) return geminiWinner.model;
  const model = await discoverGemini(apiKey);
  if (model) {
    geminiWinner = { model, at: Date.now() };
    return model;
  }
  return GEMINI_FALLBACKS[0];
}

export async function geminiModelCandidates(apiKey: string): Promise<string[]> {
  const head = await pickGeminiModel(apiKey);
  return Array.from(new Set([head, ...GEMINI_FALLBACKS]));
}