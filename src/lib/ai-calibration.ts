// src/lib/ai-calibration.ts
// A30-B2 — AI difficulty calibration + Scheme of Work prompt helpers.
//
// The AI question generator used to guess the level from the class name alone
// and write at a generic "JAMB/WAEC standard". Now every generation call gets:
//   1. an AGE CALIBRATION block derived from the class title
//      (Nursery → Primary 1–6 → JSS 1–3 → SS 1–3), tuned by the chosen
//      difficulty, written in plain terms (vocabulary, sentence length,
//      Bloom mix) so questions fit the children who will answer them;
//   2. the school's own Scheme of Work entries for that subject + class,
//      marked AUTHORITATIVE — the AI must teach/test ONLY those topics.

// ─── Class level parsing ────────────────────────────────────────────────────

export type Stage = "nursery" | "primary" | "junior" | "senior" | "unknown";

export interface ClassLevel {
  stage: Stage;
  /** grade within the stage (1-based), 0 when unknown */
  grade: number;
  /** typical age band of the children, "" when unknown */
  ageBand: string;
  /** human label used inside prompts, e.g. "JSS 2 (junior secondary, approx. ages 11-13)" */
  label: string;
}

/** Match "JSS2", "JSS 2", "Js2", "SSS1", "Primary 4", "Primary4", "Basic 5",
 *  "Grade 3", "Nursery 2", "KG 1", "Creche", "Year 6" — case/space tolerant. */
export function parseClassLevel(rawClassName: string): ClassLevel {
  const name = (rawClassName || "").toLowerCase().replace(/[_]/g, " ").replace(/\s+/g, " ").trim();

  const num = (pattern: RegExp): number => {
    const m = pattern.exec(name);
    return m ? parseInt(m[1], 10) : 0;
  };
  // digit followed by a letter (e.g. "SS2A", "JSS1B") still counts as that grade

  // Nursery / kindergarten / creche / pre-nursery
  if (/\b(nursery|kg|k\.g|kindergarten|creche|crèche|pre[- ]?school|playgroup|toddlers?)\b/.test(name)) {
    const g = num(/\b(?:nursery|kg|k\.g|kindergarten)\s*(\d)\b/);
    return { stage: "nursery", grade: g, ageBand: "3-5", label: `Nursery level (early childhood, approx. ages 3-5)` };
  }

  // Senior secondary first — "ss1"/"sss 1"/"SS2A"; guard so "ss" can't hit inside other words
  if (
    /\b(?:sss?|senior)\s*-?\s*(?:secondary)?\s*(1|2|3|one|two|three|i{1,3})(?![0-9])/.test(name) ||
    /\bss\s*[1-3]/.test(name)
  ) {
    const g = num(/\b(?:sss?|senior)\s*-?\s*(?:secondary)?\s*(\d)(?![0-9])/) || 1;
    const age = ({ 1: "14-16", 2: "15-17", 3: "16-18" } as Record<number, string>)[g] || "14-18";
    return { stage: "senior", grade: g, ageBand: age, label: `SS ${g} (senior secondary, approx. ages ${age})` };
  }

  // Junior secondary
  if (
    /\b(?:jss?|junior)\s*-?\s*(?:secondary)?\s*(1|2|3|one|two|three|i{1,3})(?![0-9])/.test(name) ||
    /\bjss?\s*[1-3]/.test(name)
  ) {
    const g = num(/\b(?:jss?|junior)\s*-?\s*(?:secondary)?\s*(\d)(?![0-9])/) || 1;
    const age = ({ 1: "10-12", 2: "11-13", 3: "12-14" } as Record<number, string>)[g] || "10-14";
    return { stage: "junior", grade: g, ageBand: age, label: `JSS ${g} (junior secondary, approx. ages ${age})` };
  }

  // Primary / basic / elementary / grade 1-6 / year 1-6
  const primaryGrade =
    num(/\b(?:primary|basic|elementary|grade|year|pri)\s*-?\s*([1-6])(?![0-9])/) ||
    num(/\bp([1-6])(?![0-9])/);
  if (primaryGrade > 0 || /\b(primary|elementary|basic)\b/.test(name)) {
    const g = primaryGrade || 1;
    const age = ({ 1: "5-7", 2: "6-8", 3: "7-9", 4: "8-10", 5: "9-11", 6: "10-12" } as Record<number, string>)[g] || "5-12";
    return { stage: "primary", grade: g, ageBand: age, label: `Primary ${g} (approx. ages ${age})` };
  }

  return { stage: "unknown", grade: 0, ageBand: "", label: (rawClassName || "").trim() || "Unspecified class" };
}

// ─── Difficulty calibration ─────────────────────────────────────────────────

/**
 * A38 - stage-aware SYSTEM prompt. The old static system prompt announced
 * "expert Nigerian exam question writer for JAMB and WAEC style tests" on every
 * call, which pulled ALL questions (even JSS1 / primary) toward senior-secondary
 * exam difficulty and overrode the age calibration in the user message. The
 * system prompt is now matched to the class stage so the model's target level
 * is locked before any user instructions arrive.
 */
export function systemPromptFor(rawClassName: string): string {
  const lvl = parseClassLevel(rawClassName);

  const jsonRule =
    "Always respond with pure valid JSON only - no markdown fences, no commentary.";

  switch (lvl.stage) {
    case "nursery":
      return (
        "You are an expert Nigerian early-childhood (nursery/kindergarten) classwork writer. " +
        "You write ORIGINAL, playful, picture-simple questions in words a 4-year-old speaks daily. " +
        "You never write exam-standard or JAMB/WAEC-style content. " + jsonRule
      );
    case "primary":
      return (
        "You are an expert Nigerian primary-school exam question writer. " +
        "You write ORIGINAL questions in very simple English, strictly from the NERDC primary " +
        "curriculum for the specified class, at the level of an average pupil of that class " +
        "(common-entrance standard at most). You never write JAMB/WAEC-style content. " + jsonRule
      );
    case "junior":
      return (
        "You are an expert Nigerian junior secondary (JSS) exam question writer. " +
        "You write ORIGINAL questions strictly from the NERDC JSS curriculum for the specified class, " +
        "at the level of an AVERAGE student of that class (BECE standard at most). " +
        "You never write JAMB/WAEC senior-standard questions: no multi-step senior calculations, " +
        "no advanced vocabulary, nothing a JSS student has not been taught yet. " + jsonRule
      );
    default:
      return (
        "You are an expert Nigerian exam question writer for JAMB and WAEC style tests. " +
        "You write ORIGINAL questions aligned with the NERDC curriculum. " + jsonRule
      );
  }
}

/**
 * Build the age-appropriateness block injected into every AI question batch.

/**
 * Build the age-appropriateness block injected into every AI question batch.
 * Bloom emphasis shifts with BOTH the class level and the chosen difficulty:
 *  - young stages lean heavily to remember/understand, short plain sentences;
 *  - "Easy" pushes further toward recall, "Hard" adds application/analysis
 *    but never beyond what the stage can handle.
 */
export function difficultyCalibration(rawClassName: string, difficulty: string): string {
  const lvl = parseClassLevel(rawClassName);
  const d = difficulty === "Easy" ? "Easy" : difficulty === "Hard" ? "Hard" : "Medium";

  const lines: string[] = [];
  lines.push(`AGE & DIFFICULTY CALIBRATION — target class: ${lvl.label}.`);

  switch (lvl.stage) {
    case "nursery":
      lines.push(
        "These are VERY young children (3-5). Questions must be picture-simple, spoken-style and playful:",
        "- Maximum 12 words per question. Vocabulary a 4-year-old speaks daily (colours, animals, numbers 1-10, family, body parts, fruits).",
        "- Options are single familiar words, max 2-3 words each. No reading paragraphs, no negative phrasing.",
        "- Mix: 90% direct recognition/recall, 10% very simple matching. NEVER ask for reasons or explanations.",
        "- Hard difficulty is NOT allowed to exceed this — it only means slightly less familiar examples."
      );
      break;
    case "primary":
      lines.push(
        `These are primary school pupils (approx. ages ${lvl.ageBand}).`,
        "- Use short, simple sentences (max 15 words). Everyday Nigerian examples: market, kobo/naira, home, school, animals, weather, local foods.",
        "- Define ANY technical word inside the question itself. No double negatives, no trick wording, no ambiguous pronouns.",
        `- Mix: ${d === "Hard" ? "60% remember/understand, 30% application, 10% simple analysis" : d === "Easy" ? "85% remember, 15% understand" : "75% remember/understand, 25% application"}.`,
        "- One idea per question. Calculations (if any) stay single-step with small numbers."
      );
      break;
    case "junior":
      lines.push(
        `These are junior secondary students (approx. ages ${lvl.ageBand}) following the NERDC JSS curriculum.`,
        "- Clear classroom English, max 20 words per question; introduce subject terminology gently and define it on first use.",
        "- Nigerian everyday contexts (naira, litres, kilometres, local markets, NEPA/power, football, farming) wherever natural.",
        `- Mix: ${d === "Hard" ? "45% remember/understand, 40% application, 15% analysis" : d === "Easy" ? "75% remember/understand, 25% application" : "60% remember/understand, 35% application, 5% analysis"}.`,
        "- At most one two-step calculation per question, with friendly numbers."
      );
      break;
    case "senior":
      lines.push(
        `These are senior secondary students (approx. ages ${lvl.ageBand}) — WAEC/NECO/JAMB standard applies, but age-appropriate wording still matters.`,
        "- Precise subject vocabulary is expected now; still avoid ambiguous or trick phrasing and double negatives.",
        `- Mix: ${d === "Hard" ? "35% remember/understand, 45% application, 20% analysis/interpretation" : d === "Easy" ? "65% remember/understand, 35% application" : "50% remember/understand, 40% application, 10% analysis"}.`,
        "- Calculations must use realistic WAEC-style values and stay solvable in 1-3 steps."
      );
      break;
    default:
      lines.push(
        "Calibrate wording to a typical Nigerian secondary student of the named class.",
        "- Plain, precise classroom English; no trick phrasing, no double negatives, define technical terms on first use.",
        `- Mix: ${d === "Hard" ? "40% remember/understand, 40% application, 20% analysis" : "55% remember/understand, 40% application, 5% analysis"}.`
      );
  }

  lines.push(
    "Write every question in plain language a typical student of this class reads on first attempt - the test measures KNOWLEDGE, not reading speed or puzzle skills.",
    "Prefer 'remember/understand' style openers (What is..., Which of these..., Who..., When..., The main difference...) over puzzle-style stems.",
    "A38 - THIS CALIBRATION IS BINDING AND OVERRIDES ANY GENERAL EXAM STANDARD:",
    "- Target the AVERAGE student of this class who was taught the topic, not the strongest student.",
    "- If a drafted question would be too difficult for this class, simplify it (shorter stem, friendlier numbers, more familiar context) - do not drop the topic.",
    "- Every technical term must already have been taught at this level, or be defined inside the question."
  );

  return lines.join("\n");
}

// ─── Scheme of Work block ───────────────────────────────────────────────────

export interface SchemeEntryLite {
  week?: string;
  topic?: string;
  content?: string;
  term?: string;
}

const SCHEME_TOPIC_CLIP = 220; // chars per entry shown to the model

/**
 * Render the school's Scheme of Work entries as an AUTHORITATIVE prompt block.
 * Returns "" when there are no entries, so callers can skip it cleanly.
 */
export function schemeBlock(entries: SchemeEntryLite[]): string {
  const rows = entries
    .map((e) => {
      const week = (e.week || "").trim();
      const topic = (e.topic || "").trim();
      const content = (e.content || "").trim().replace(/\s+/g, " ");
      if (!topic) return "";
      const clipped = content.length > SCHEME_TOPIC_CLIP ? `${content.slice(0, SCHEME_TOPIC_CLIP)}…` : content;
      const label = week ? `Week ${week}` : "General";
      return `- ${label}: ${topic}${clipped ? ` — covers: ${clipped}` : ""}`;
    })
    .filter(Boolean);

  if (rows.length === 0) return "";

  return [
    "OFFICIAL SCHEME OF WORK — entered by the school for this exact subject and class. It is AUTHORITATIVE:",
    ...rows,
    "STRICT SCHEME RULES:",
    "1. Every question MUST be drawn from the topics listed above (use the 'covers:' notes to pick sub-skills and examples).",
    "2. Do NOT test any topic that is not in the scheme, even if it is common in the subject generally.",
    "3. Keep the wording of questions within what a lesson on that topic would actually have taught.",
  ].join("\n");
}