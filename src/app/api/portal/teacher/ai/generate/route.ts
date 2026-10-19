import { db } from "@/lib/db";
import { NextResponse } from "next/server";
import { pickGroqModel, pickOpenAIModel, pickGeminiModel } from "@/lib/ai-models";
import { isStaffRole } from "@/lib/cbt";

function getTenantId(request: Request): string {
  return request.headers.get("x-tenant-id") || "";
}

function getUserId(request: Request): string {
  return request.headers.get("x-user-id") || "";
}

const DAILY_LIMIT = parseInt(process.env.TEACHER_DAILY_AI_LIMIT || process.env.AI_DAILY_LIMIT || "20", 10);

async function getTodayUsage(tenantId: string, teacherId: string): Promise<number> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const activities = await db.teacherActivity.count({
    where: {
      tenantId,
      teacherId,
      action: "generate",
      createdAt: { gte: start },
    },
  });
  return activities;
}

function resolveProvider(): { name: string; key: string }[] {
  const providers: { name: string; key: string }[] = [];
  if (process.env.GROQ_API_KEY) {
    providers.push({ name: "groq", key: process.env.GROQ_API_KEY });
  }
  if (process.env.OPENAI_API_KEY) {
    providers.push({ name: "openai", key: process.env.OPENAI_API_KEY });
  }
  if (process.env.GEMINI_API_KEY) {
    providers.push({ name: "gemini", key: process.env.GEMINI_API_KEY });
  }
  return providers;
}

// --- A30-B2 - server-side markdown-fence stripper ---------------------------
// The model sometimes wraps its whole reply in ``` fences even when told not
// to. The teacher would then see raw code while streaming. Every provider
// stream is piped through this stripper BEFORE reaching the client: fence
// lines (```/```lang) are removed in real time, inner content is kept, and a
// fence marker split across chunks is still caught via the pending buffer.
class FenceStripper {
  private pending = ""; // possibly-incomplete last line
  private finished = false;

  push(chunk: string): string {
    if (this.finished) return chunk;
    this.pending += chunk;
    const lines = this.pending.split("\n");
    this.pending = lines.pop() ?? ""; // hold the last (maybe incomplete) line
    const kept = lines.filter((l) => !FenceStripper.isFenceLine(l));
    return kept.length > 0 ? kept.join("\n") + "\n" : "";
  }

  flush(): string {
    if (this.finished) return "";
    this.finished = true;
    const rest = this.pending;
    this.pending = "";
    if (!rest) return "";
    return FenceStripper.isFenceLine(rest) ? "" : rest;
  }

  static isFenceLine(line: string): boolean {
    return /^\s*```/.test(line);
  }
}

async function streamGroq(
  prompt: string,
  apiKey: string,
  controller: ReadableStreamDefaultController,
  systemPrompt: string
): Promise<boolean> {
  const groqModel = await pickGroqModel(apiKey);
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: groqModel,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: prompt },
      ],
      temperature: 0.7,
      max_tokens: 16000,
      stream: true,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Groq ${res.status}: ${text.slice(0, 200)}`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body from Groq");

  const encoder = new TextEncoder();
  const stripper = new FenceStripper(); // A30-B2 - strip ``` fences live
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("data: ")) continue;
      const data = trimmed.slice(6);
      if (data === "[DONE]") continue;
      try {
        const parsed = JSON.parse(data);
        const content = parsed.choices?.[0]?.delta?.content || "";
        if (content) {
          const safe = stripper.push(content);
          if (safe) controller.enqueue(encoder.encode(safe));
        }
      } catch {
        // skip malformed chunks
      }
    }
  }
  const tail = stripper.flush();
  if (tail) controller.enqueue(encoder.encode(tail));
  return true;
}

async function streamOpenAI(
  prompt: string,
  apiKey: string,
  controller: ReadableStreamDefaultController,
  systemPrompt: string
): Promise<boolean> {
  const openaiModel = await pickOpenAIModel(apiKey);
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: openaiModel,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: prompt },
      ],
      temperature: 0.7,
      max_tokens: 16000,
      stream: true,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`OpenAI ${res.status}: ${text.slice(0, 200)}`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body from OpenAI");

  const encoder = new TextEncoder();
  const stripper = new FenceStripper(); // A30-B2 - strip ``` fences live
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("data: ")) continue;
      const data = trimmed.slice(6);
      if (data === "[DONE]") continue;
      try {
        const parsed = JSON.parse(data);
        const content = parsed.choices?.[0]?.delta?.content || "";
        if (content) {
          const safe = stripper.push(content);
          if (safe) controller.enqueue(encoder.encode(safe));
        }
      } catch {
        // skip
      }
    }
  }
  const tail = stripper.flush();
  if (tail) controller.enqueue(encoder.encode(tail));
  return true;
}

async function streamGemini(
  prompt: string,
  apiKey: string,
  controller: ReadableStreamDefaultController,
  systemPrompt: string
): Promise<boolean> {
  const geminiModel = await pickGeminiModel(apiKey);
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:streamGenerateContent?alt=sse&key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: systemPrompt + "\n\n" + prompt }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 16000 },
      }),
    }
  );

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Gemini ${res.status}: ${text.slice(0, 200)}`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body from Gemini");

  const encoder = new TextEncoder();
  const stripper = new FenceStripper(); // A30-B2 - strip ``` fences live
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("data: ")) continue;
      try {
        const parsed = JSON.parse(trimmed.slice(6));
        const content = parsed.candidates?.[0]?.content?.parts?.[0]?.text || "";
        if (content) {
          const safe = stripper.push(content);
          if (safe) controller.enqueue(encoder.encode(safe));
        }
      } catch {
        // skip
      }
    }
  }
  const tail = stripper.flush();
  if (tail) controller.enqueue(encoder.encode(tail));
  return true;
}

function generateFallbackContent(
  subject: string,
  className: string,
  syllabusText: string
): object[] {
  const lines = syllabusText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const weeks: object[] = [];
  for (let i = 0; i < 10 && i < lines.length; i++) {
    weeks.push({
      week: i + 1,
      topics: [lines[i] || `Topic ${i + 1}`],
      referenceMaterials: "Textbook and class notes",
      performanceObjectives: "Students should understand the topic covered this week.",
      previousKnowledge: "Prior lesson content.",
      instructionalMaterials: "Chalkboard, textbook, charts",
      presentation: [
        { step: 1, title: "Introduction", content: "Introduce the topic with real-life examples." },
        { step: 2, title: "Explanation", content: "Explain key concepts in detail." },
        { step: 3, title: "Demonstration", content: "Demonstrate with practical examples." },
        { step: 4, title: "Practice", content: "Students practice with guided exercises." },
        { step: 5, title: "Conclusion", content: "Summarize and give assignment." },
      ],
      evaluation: "Class discussion and written exercise.",
      assignment: "Complete exercises from the textbook.",
    });
  }
  return weeks;
}

function buildLessonNotesPrompt(
  subject: string,
  className: string,
  syllabusText: string,
  term: string,
  session: string
): string {
  return `You are an expert Nigerian curriculum lesson note writer. Generate a COMPLETE 10-week termly lesson plan.

SUBJECT: ${subject}
CLASS: ${className}
TERM: ${term}
SESSION: ${session}

SYLLABUS / SCHEME OF WORK (provided by teacher):
 ${syllabusText}

INSTRUCTIONS:
1. Create exactly 10 weeks of lesson notes (Week 1 to Week 10).
2. Weeks 11 and 12 are reserved for revision and examinations - do NOT include them.
3. Distribute the syllabus topics across the 10 weeks logically.
4. If a week has multiple topics, create separate presentation steps for each.
5. Each week MUST have this exact JSON structure:

{
  "weeks": [
    {
      "week": 1,
      "topics": ["Topic name"],
      "referenceMaterials": "Textbooks and materials",
      "performanceObjectives": "By the end of the lesson, students should be able to...",
      "previousKnowledge": "What students already know",
      "instructionalMaterials": "Teaching aids and materials",
      "presentation": [
        {"step": 1, "title": "Introduction", "content": "Detailed introduction..."},
        {"step": 2, "title": "Explanation", "content": "Detailed explanation..."},
        {"step": 3, "title": "Demonstration/Guided Practice", "content": "Detailed demonstration..."},
        {"step": 4, "title": "Practice/Activity", "content": "Detailed practice activities..."},
        {"step": 5, "title": "Conclusion/Summary", "content": "Detailed conclusion..."}
      ],
      "evaluation": "How to evaluate students' understanding",
      "assignment": "Homework/assignment for the week"
    }
  ]
}

CRITICAL RULES:
- Align ALL content with the NERDC (Nigerian Educational Research and Development Council) curriculum.
- Make content detailed and top-notch - this is a professional lesson note.
- Each presentation step should have at least 3-5 sentences of detailed content.
- Performance objectives should be specific and measurable.
- Instructional materials should be specific to the topic.
- Reference materials should include actual textbook titles where possible.
- Evaluation should include specific questions or assessment methods.
- Assignment should be specific and related to the week's topic.
- Respond with ONLY the JSON object, no markdown code fences, no explanation.
- The JSON must be valid and parseable.`;
}

export async function POST(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);

    if (!tenantId || !userId) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Resolve the usage bucket: real Teacher id when available, otherwise the
    // user id - so ADMIN / PRINCIPAL accounts can use the AI assistant too.
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { teacherId: true, role: true },
    });

    if (!user || !isStaffRole(user.role)) {
      return new Response(JSON.stringify({ error: "Access denied" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    const teacherId = user.teacherId || userId;

    // Check daily limit
    const todayUsage = await getTodayUsage(tenantId, teacherId);
    if (todayUsage >= DAILY_LIMIT) {
      return new Response(
        JSON.stringify({ error: `Daily limit of ${DAILY_LIMIT} generations reached. Try again tomorrow.` }),
        { status: 429, headers: { "Content-Type": "application/json" } }
      );
    }

    const body = await request.json();
    const { subject, className, syllabusText, term, session, type } = body;

    if (type === "lesson-notes") {
      // 10-week lesson notes generation
      if (!subject || !className || !syllabusText) {
        return new Response(
          JSON.stringify({ error: "Subject, class, and syllabus text are required" }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }

      const prompt = buildLessonNotesPrompt(
        subject,
        className,
        syllabusText,
        term || "First Term",
        session || new Date().getFullYear().toString()
      );

      // The 10-week path is consumed programmatically - it genuinely needs JSON
      const lessonNotesSystem =
        "You are an expert Nigerian curriculum lesson plan writer. You create detailed, NERDC-aligned lesson notes for Nigerian schools. Respond with pure JSON only - no markdown fences, no commentary.";

      const providers = resolveProvider();

      const stream = new ReadableStream({
        async start(controller) {
          const encoder = new TextEncoder();

          // Send metadata first
          controller.enqueue(
            encoder.encode(
              JSON.stringify({
                type: "meta",
                remaining: DAILY_LIMIT - todayUsage - 1,
                total: DAILY_LIMIT,
              }) + "\n"
            )
          );

          let success = false;

          for (const provider of providers) {
            try {
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({
                    type: "status",
                    message: `Generating with ${provider.name}...`,
                  }) + "\n"
                )
              );

              if (provider.name === "groq") {
                await streamGroq(prompt, provider.key, controller, lessonNotesSystem);
              } else if (provider.name === "openai") {
                await streamOpenAI(prompt, provider.key, controller, lessonNotesSystem);
              } else if (provider.name === "gemini") {
                await streamGemini(prompt, provider.key, controller, lessonNotesSystem);
              }

              success = true;
              break;
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : "Unknown error";
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({
                    type: "status",
                    message: `${provider.name} failed: ${msg}. Switching...`,
                  }) + "\n"
                )
              );
            }
          }

          if (!success) {
            controller.enqueue(
              encoder.encode(
                JSON.stringify({
                  type: "status",
                  message: "No AI provider configured. Add GROQ_API_KEY (free key at console.groq.com), OPENAI_API_KEY, or GEMINI_API_KEY to your .env file and restart the server. Using a basic template for now.",
                }) + "\n"
              )
            );
            const fallback = generateFallbackContent(subject, className, syllabusText);
            controller.enqueue(
              encoder.encode(JSON.stringify({ type: "data", content: { weeks: fallback } }) + "\n")
            );
          }

          controller.close();

          // Track usage (fire and forget)
          try {
            await db.teacherActivity.create({
              data: {
                tenantId,
                teacherId,
                action: "generate",
                points: 1,
                details: `Generated 10-week lesson notes for ${subject} - ${className}`,
              },
            });
          } catch {
            // tracking failure is non-critical
          }
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        },
      });
    }

    // Default: single-topic generation (lesson note or exam paper)
    // A29-hotfix: `week` was referenced but never destructured - crashed the
    // Create tab (lesson note / exam paper) with ReferenceError at runtime.
    const { topic, level, resourceType, week } = body;
    if (!topic) {
      return new Response(
        JSON.stringify({ error: "Topic is required" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    const isExamPaper = resourceType === "exam-paper";
    const meta = [
      subject ? `Subject: ${subject}` : "",
      className ? `Class: ${className}` : "",
      term ? `Term: ${term}` : "",
      week ? `Week: ${week}` : "",
    ].filter(Boolean).join(" | ");

    const generalPrompt = isExamPaper
      ? `Write a complete, classroom-ready EXAM PAPER on the topic below for a Nigerian secondary school.

 ${meta}
TOPIC: ${topic}

FORMAT the paper exactly like this (plain text with Markdown headings and bold - NOT JSON, NOT code):

# ${topic || "Subject"} - Examination
**${[subject, className].filter(Boolean).join(" | ") || "Class"}** | Time: 1 hour | Total: 70 marks

## SECTION A - Objectives (30 marks)
*Answer ALL questions. Each question carries 1 mark.*

1. Question text...
   A. option   B. option   C. option   D. option
(repeat for 30 objective questions)

## SECTION B - Theory (40 marks)
*Answer any FOUR questions. Each question carries 10 marks.*

1. (a) sub-question... (4 marks)
   (b) sub-question... (3 marks)
   (c) sub-question... (3 marks)
(repeat for 4-5 theory questions with mark allocations)

---
## ANSWER KEY (for the teacher - delete before printing for students)
**Section A:** 1. B  2. C  3. A ... (list every answer)
**Section B:** marking guide in 2-4 bullet points per question.

RULES:
- Align every question with the NERDC (Nigerian Educational Research and Development Council) curriculum for the class level.
- Use Nigerian contexts and examples where natural.
- Section A must have exactly 30 objective questions worth 1 mark each (30 marks total).
- Section B must total 40 marks with clear per-part mark allocations.
- Distractors must be plausible; no "all of the above".
- Difficulty should match the class level and mix recall, understanding and application.
- Output clean Markdown ONLY. Never wrap the response in code fences. Never output JSON.`
      : `Write a detailed Nigerian curriculum lesson note on the topic below.

 ${meta}
TOPIC: ${topic}

FORMAT the lesson note exactly like this (plain text with Markdown headings and bold - NOT JSON, NOT code):

# Lesson Note - ${topic}

**Subject:** ${subject || "[subject]"}
**Class:** ${className || "[class]"}
**Term:** ${term || "[term]"}${week ? `\n**Week:** ${week}` : ""}
**Duration:** 40 minutes

## Reference Materials
- (list real textbook titles and materials)

## Performance Objectives
By the end of the lesson, students should be able to:
1. (specific, measurable objective)
2. ...
3. ...

## Previous Knowledge
(2-3 sentences on what students already know)

## Instructional Materials
- (specific teaching aids for this topic)

## Lesson Presentation
**Step 1 - Introduction (5 min):** (3-5 detailed sentences...)
**Step 2 - Explanation (10 min):** (detailed teaching content with examples...)
**Step 3 - Demonstration/Guided Practice (10 min):** (...)
**Step 4 - Practice/Activity (10 min):** (...)
**Step 5 - Conclusion/Summary (5 min):** (...)

## Evaluation
1. (specific question)
2. (specific question)
3. (specific question)

## Assignment
(specific homework tied to the topic)

RULES:
- Align ALL content with the NERDC (Nigerian Educational Research and Development Council) curriculum for the class level, and WAEC/NECO standards for senior classes.
- Use Nigerian contexts and examples where natural.
- Every presentation step needs 3-5 sentences of real teaching content - not placeholders.
- Output clean Markdown ONLY. Never wrap the response in code fences. Never output JSON.`;

    const generalSystem =
      "You are an expert Nigerian curriculum writer. You write clean, well-structured Markdown documents for teachers - headings, bold labels, numbered lists. You NEVER output JSON and NEVER wrap your response in code fences. Never begin your reply with a code fence, and never output HTML, JavaScript or any other programming code. Your output is displayed directly to the teacher, so it must read like a finished professional document, not source code.";

    const providers = resolveProvider();

    const stream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();

        controller.enqueue(
          encoder.encode(
            JSON.stringify({
              type: "meta",
              remaining: DAILY_LIMIT - todayUsage - 1,
              total: DAILY_LIMIT,
            }) + "\n"
          )
        );

        let success = false;

        for (const provider of providers) {
          try {
            controller.enqueue(
              encoder.encode(
                JSON.stringify({
                  type: "status",
                  message: `Generating with ${provider.name}...`,
                }) + "\n"
              )
            );

            if (provider.name === "groq") {
              await streamGroq(generalPrompt, provider.key, controller, generalSystem);
            } else if (provider.name === "openai") {
              await streamOpenAI(generalPrompt, provider.key, controller, generalSystem);
            } else if (provider.name === "gemini") {
              await streamGemini(generalPrompt, provider.key, controller, generalSystem);
            }

            success = true;
            break;
          } catch {
            controller.enqueue(
              encoder.encode(
                JSON.stringify({
                  type: "status",
                  message: `${provider.name} failed. Switching...`,
                }) + "\n"
              )
            );
          }
        }

        if (!success) {
          controller.enqueue(
            encoder.encode(
              JSON.stringify({
                type: "status",
                message: "No AI provider configured. Add GROQ_API_KEY (free key at console.groq.com), OPENAI_API_KEY, or GEMINI_API_KEY to your .env file and restart the server.",
              }) + "\n"
            )
          );
          controller.enqueue(
            encoder.encode("Unable to generate content. Please ask your school admin to configure an AI provider key (GROQ_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY) in the .env file.")
          );
        }

        controller.close();

        try {
          await db.teacherActivity.create({
            data: {
              tenantId,
              teacherId,
              action: "generate",
              points: 1,
              details: `Generated ${isExamPaper ? "exam paper" : "lesson note"} on: ${topic}`,
            },
          });
        } catch {}
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

// PATCH - Track usage for non-streaming actions
export async function PATCH(request: Request) {
  try {
    const tenantId = getTenantId(request);
    const userId = getUserId(request);
    const body = await request.json();
    const { action, points, details } = body;

    if (!tenantId || !userId || !action) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const user = await db.user.findUnique({
      where: { id: userId },
      select: { teacherId: true },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    await db.teacherActivity.create({
      data: {
        tenantId,
        teacherId: user.teacherId || userId,
        action,
        points: points || 0,
        details: details || "",
      },
    });

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}