import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";

import { getDb, schema } from "../db/index.js";
import type { ExamQuestion, MCQQuestion, ToolActivity } from "../db/schema.js";
import { workspaceDirFor } from "../paths.js";
import {
  allProviders,
  getProvider,
  type AgentEvent,
  type LLMProvider,
  type ProviderRequest,
} from "../services/providers/index.js";
import { recentChat } from "../services/history.js";
import { sourcePolicy, visualsPolicy } from "../services/prompts.js";
import { readVideo, videoPrompt } from "../services/video.js";
import { selectContext } from "../services/retrieval.js";
import { prepareWorkspace } from "../services/workspace.js";
import {
  serializeExamSession,
  serializeFlashcard,
  serializeMCQSession,
  serializeSummary,
  serializeVideo,
} from "./serialize.js";
import { libraryScope, scopeNote, type LibraryScope } from "../services/scope.js";

export const aiRoute = new Hono();

interface BaseRequest {
  openbook_id: string;
  provider?: string | null;
  model?: string | null;
  ollama_url?: string | null;
  /** legacy field from the pre-provider client */
  ollama_model?: string | null;
  /** reasoning effort for models that support it; omitted = runtime default */
  effort?: string | null;
}

/**
 * Assemble everything a provider needs. Context is only built for providers
 * that cannot read the library themselves, and only from ticked files.
 */
async function buildRequest(
  body: BaseRequest,
  provider: LLMProvider,
  query: string,
  scope: LibraryScope,
  { allowWeb = false } = {},
): Promise<ProviderRequest> {
  const openbookId = body.openbook_id;
  if (provider.readsWorkspace) {
    await prepareWorkspace(openbookId, workspaceDirFor(openbookId));
  }
  return {
    openbookId,
    model: body.model ?? body.ollama_model ?? null,
    effort: body.effort ?? null,
    // a provider without a search tool stays library-only whatever was asked
    allowWeb: allowWeb && provider.supportsWeb,
    ollamaUrl: body.ollama_url,
    workspaceDir: workspaceDirFor(openbookId),
    context: provider.consumesContext
      ? await selectContext(openbookId, query, {
          documentIds: scope.hasExclusions
            ? scope.included.map((d) => d.id)
            : undefined,
        })
      : "",
  };
}

/** Refuse rather than let a model answer from nothing. */
function assertHasMaterial(scope: LibraryScope) {
  if (!scope.all.length) {
    throw new HTTPException(400, {
      message: "This OpenBook has no material yet — add a folder or files",
    });
  }
  if (!scope.included.length) {
    throw new HTTPException(400, {
      message: "No files are ticked — tick at least one file in the library",
    });
  }
}

/**
 * Unticked files are already out of an agent's reach, but the chat so far may
 * mention one from earlier, so the tick state is stated as well, along with
 * whether this request may use the internet.
 */
const withScope = (
  text: string,
  provider: LLMProvider,
  scope: LibraryScope,
  allowWeb = false,
) =>
  provider.consumesContext
    ? text
    : `${scopeNote(scope)}\n${sourcePolicy(allowWeb)}\n\n${text}`;

/**
 * Local models routinely wrap JSON in prose or fences. Mirrors the
 * strip-then-regex fallback the Python version used at each call site.
 */
function parseJsonLoose<T>(raw: string, what: string): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/, "")
    .trim();
  const inner = cleaned.match(/[[{][\s\S]*[\]}]/)?.[0] ?? cleaned;

  for (const text of [cleaned, inner, withEscapedLines(inner)]) {
    try {
      return JSON.parse(text) as T;
    } catch {
      /* try the next */
    }
  }
  throw new HTTPException(500, {
    message: `AI returned malformed ${what}. Please try again.`,
  });
}

/** Real line breaks inside a JSON string, which models write in long ones. */
const withEscapedLines = (json: string) =>
  json.replace(/"(?:[^"\\]|\\[\s\S])*"/g, (text) =>
    text.replace(/\r?\n/g, "\\n").replace(/\t/g, "\\t"),
  );

/** Models sometimes wrap the array: `{"flashcards": [...]}`. */
function asArray(parsed: unknown): Record<string, unknown>[] {
  if (Array.isArray(parsed)) return parsed.filter((x) => x && typeof x === "object");
  if (parsed && typeof parsed === "object") {
    const inner = Object.values(parsed).find(Array.isArray);
    if (inner) return asArray(inner);
  }
  return [];
}

/**
 * Agents get no pre-built context, so the task has to point them at the
 * library rather than at "the provided documents".
 */
const sourceClause = (provider: LLMProvider) =>
  provider.consumesContext
    ? "the provided documents"
    : "the student's library (find the material with your tools first)";

aiRoute.post("/chat", async (c) => {
  const body = await c.req.json<
    BaseRequest & {
      message: string;
      /** id the renderer already displays the message under */
      message_id?: string;
      /** the student allowed internet sources for this question */
      allow_web?: boolean;
      /** the student wants diagrams where they help */
      diagrams?: boolean;
      /** and explanations they can play with */
      interactive?: boolean;
      images?: string[];
    }
  >();

  const provider = await getProvider(body.provider);
  const scope = await libraryScope(body.openbook_id);
  assertHasMaterial(scope);
  const base = await buildRequest(body, provider, body.message, scope, {
    allowWeb: body.allow_web === true,
  });

  const history = await recentChat(body.openbook_id, body.message_id);

  // The question is saved before the model runs, so it survives a failed
  // turn. The renderer supplies the id it already shows the message under;
  // a retried request with the same id is a no-op rather than a duplicate.
  await getDb()
    .insert(schema.messages)
    .values({
      id: body.message_id ?? randomUUID(),
      openbookId: body.openbook_id,
      role: "user",
      content: body.message,
      image: body.images?.[0] ?? null,
    })
    .onConflictDoNothing();

  const visuals = {
    diagrams: body.diagrams === true,
    interactive: body.interactive === true,
  };
  // the others are told in their system message
  const question = provider.readsWorkspace
    ? `${visualsPolicy(visuals)}\n\n${body.message}`
    : body.message;

  return streamSSE(c, async (stream) => {
    // If the student leaves mid-answer the socket closes, but the turn keeps
    // running and is still saved — they find the reply when they come back.
    const send = async (event: AgentEvent & { messageId?: string }) => {
      if (stream.aborted) return;
      try {
        await stream.writeSSE({ data: JSON.stringify(event) });
      } catch {
        /* client gone */
      }
    };

    let full = "";
    const tools: ToolActivity[] = [];
    try {
      for await (const event of provider.streamChat({
        ...base,
        visuals,
        message: withScope(question, provider, scope, base.allowWeb),
        history,
        images: body.images,
      })) {
        if (event.type === "text") full += event.delta;
        if (event.type === "tool") {
          tools.push({ name: event.name, summary: event.summary });
        }
        if (event.type === "done") {
          full = event.full || full;
          const [reply] = await getDb()
            .insert(schema.messages)
            .values({
              id: randomUUID(),
              openbookId: body.openbook_id,
              role: "assistant",
              content: full,
              tools: tools.length ? tools : null,
            })
            .returning();
          await send({ ...event, full, messageId: reply.id });
          continue;
        }
        await send(event);
      }
    } catch (err) {
      await send({ type: "error", message: (err as Error).message });
    }
  });
});

/** Shared shape for the bulk generators. */
async function runGenerator(
  body: BaseRequest,
  query: string,
  buildPrompt: (provider: LLMProvider) => string,
): Promise<string> {
  const scope = await libraryScope(body.openbook_id);
  assertHasMaterial(scope);
  const provider = await getProvider(body.provider);
  const base = await buildRequest(body, provider, query, scope);
  return provider.generate({
    ...base,
    prompt: withScope(buildPrompt(provider), provider, scope),
  });
}

aiRoute.post("/summarise", async (c) => {
  const body = await c.req.json<BaseRequest>();
  const summary = await runGenerator(
    body,
    "summary key topics main points",
    (p) => `Generate a comprehensive summary of ${sourceClause(p)}.
Structure it with:
- Key Topics
- Main Points
- Important Details
- Conclusion`,
  );
  const [row] = await getDb()
    .insert(schema.summaries)
    .values({ id: randomUUID(), openbookId: body.openbook_id, content: summary })
    .returning();
  return c.json({ summary: serializeSummary(row) });
});

aiRoute.post("/flashcards", async (c) => {
  const body = await c.req.json<BaseRequest>();
  const response = await runGenerator(
    body,
    "flashcards key facts definitions",
    (p) => `Generate 10 flashcards from ${sourceClause(p)}.
Return ONLY a JSON array in this exact format, no other text, no markdown, no backticks:
[
  {"front": "question here", "back": "answer here"}
]
Never use "question" or "answer" as keys, always use "front" and "back".`,
  );
  const parsed = asArray(parseJsonLoose<unknown>(response, "flashcards"));
  // models drift to question/answer keys despite the prompt
  const cards = parsed
    .map((card: Record<string, unknown>) => ({
      front: String(card.front ?? card.question ?? "").trim(),
      back: String(card.back ?? card.answer ?? "").trim(),
    }))
    .filter((card) => card.front && card.back);
  if (!cards.length) {
    throw new HTTPException(500, {
      message: "AI returned no usable flashcards. Please try again.",
    });
  }

  const rows = await getDb()
    .insert(schema.flashcards)
    .values(
      cards.map((card) => ({
        id: randomUUID(),
        openbookId: body.openbook_id,
        ...card,
      })),
    )
    .returning();
  return c.json({ flashcards: rows.map(serializeFlashcard) });
});

aiRoute.post("/exam", async (c) => {
  const body = await c.req.json<BaseRequest>();
  const response = await runGenerator(
    body,
    "exam questions key concepts",
    (p) => `Generate 5 exam questions from ${sourceClause(p)}.
Return ONLY a JSON array in this exact format, no other text:
[
  {"question": "question here", "answer": "detailed answer here"}
]
Do not use backslashes, escape characters, or special formatting in the JSON values.`,
  );
  const questions: ExamQuestion[] = asArray(
    parseJsonLoose<unknown>(response, "questions"),
  )
    .map((q: Record<string, unknown>) => ({
      id: randomUUID(),
      question: String(q.question ?? "").trim(),
      answer: String(q.answer ?? "").trim(),
      userAnswer: "",
    }))
    .filter((q) => q.question);
  if (!questions.length) {
    throw new HTTPException(500, {
      message: "AI returned no usable questions. Please try again.",
    });
  }

  const [row] = await getDb()
    .insert(schema.examSessions)
    .values({ id: randomUUID(), openbookId: body.openbook_id, questions })
    .returning();
  return c.json({ session: serializeExamSession(row) });
});

aiRoute.post("/mcq", async (c) => {
  const body = await c.req.json<BaseRequest>();
  const response = await runGenerator(
    body,
    "multiple choice questions key concepts",
    (p) => `Generate 5 multiple choice questions from ${sourceClause(p)}.
Return ONLY a JSON array in this exact format, no other text:
[
  {
    "question": "question here",
    "options": ["option A", "option B", "option C", "option D"],
    "correct_index": 0
  }
]
The correct_index must be the integer index (0, 1, 2, or 3) of the correct option in the options array. Never use an "answer" field.`,
  );
  const questions: MCQQuestion[] = asArray(
    parseJsonLoose<unknown>(response, "MCQ questions"),
  )
    .map((q: Record<string, unknown>) => {
      const options = Array.isArray(q.options) ? q.options.map(String) : [];
      // Number(null) is 0, which would quietly make option A correct
      let correctIndex =
        q.correct_index == null ? NaN : Number(q.correct_index);
      // some models name the right option instead of indexing it
      if (!Number.isInteger(correctIndex) && typeof q.answer === "string") {
        const answer = q.answer.toLowerCase().trim();
        correctIndex = options.findIndex(
          (o) => o.toLowerCase().trim() === answer,
        );
      }
      return {
        id: randomUUID(),
        question: String(q.question ?? "").trim(),
        options,
        correctIndex,
        selectedIndex: null,
      };
    })
    // a question whose right answer cannot be identified cannot be scored
    .filter(
      (q) =>
        q.question &&
        q.options.length >= 2 &&
        Number.isInteger(q.correctIndex) &&
        q.correctIndex >= 0 &&
        q.correctIndex < q.options.length,
    );
  if (!questions.length) {
    throw new HTTPException(500, {
      message: "AI returned no usable questions. Please try again.",
    });
  }

  const [row] = await getDb()
    .insert(schema.mcqSessions)
    .values({ id: randomUUID(), openbookId: body.openbook_id, questions })
    .returning();
  return c.json({ session: serializeMCQSession(row) });
});

aiRoute.post("/video", async (c) => {
  const body = await c.req.json<BaseRequest & { topic?: string | null }>();
  const topic = (body.topic ?? "").trim().slice(0, 300);
  const response = await runGenerator(
    body,
    // no topic: an even spread of the material, not whatever matches a phrase
    topic,
    (p) => videoPrompt(sourceClause(p), topic),
  );
  const { included } = await libraryScope(body.openbook_id);
  const video = readVideo(
    parseJsonLoose<unknown>(response, "video"),
    included.map((d) => d.relPath),
  );
  if (video === "not covered") {
    throw new HTTPException(422, {
      message:
        "Your ticked files don't seem to cover that. Try another topic, or tick more files.",
    });
  }
  if (!video) {
    throw new HTTPException(500, {
      message: "AI returned no usable scenes. Please try again.",
    });
  }

  const [row] = await getDb()
    .insert(schema.videos)
    .values({ id: randomUUID(), openbookId: body.openbook_id, ...video })
    .returning();
  return c.json({ video: serializeVideo(row) });
});

aiRoute.post("/mark-exam", async (c) => {
  // NOTE: the Python original read body.ollama_url / body.ollama_model off a
  // MarkExamRequest that never declared them, so this endpoint raised
  // AttributeError on every call.
  const body = await c.req.json<
    BaseRequest & { questions_and_answers: unknown[] }
  >();

  const provider = await getProvider(body.provider);
  const scope = await libraryScope(body.openbook_id);
  const base = await buildRequest(body, provider, "", scope);

  const response = await provider.generate({
    ...base,
    // marking needs only the questions and answers, never the library
    context: "",
    prompt: `You are marking a student's exam. For each question, compare the student's answer to the model answer and provide:
1. A score out of 10
2. Brief encouraging feedback
3. What they got right
4. What they missed (if anything)

Questions and answers:
${JSON.stringify(body.questions_and_answers, null, 2)}

Return ONLY a JSON object in this exact format, no other text:
{
  "total_score": 0,
  "max_score": 0,
  "percentage": 0,
  "results": [
    {
      "question": "...",
      "user_answer": "...",
      "score": 0,
      "max_score": 10,
      "feedback": "...",
      "what_you_got_right": "...",
      "what_you_missed": "..."
    }
  ]
}`,
  });

  return c.json(parseJsonLoose(response, "marking results"));
});

/** Drives the model picker: which providers work, and what they offer. */
aiRoute.get("/providers", async (c) => {
  const ollamaUrl = c.req.query("ollama_url");
  const statuses = await Promise.all(
    (await allProviders()).map((p) => p.status(ollamaUrl)),
  );
  return c.json({ providers: statuses });
});

/** Kept for the Settings dialog's Ollama model list. */
aiRoute.get("/models", async (c) => {
  const status = await (await getProvider("ollama")).status(
    c.req.query("ollama_url"),
  );
  if (!status.available && !status.models.length) {
    throw new HTTPException(503, {
      message: status.reason ?? "Could not reach Ollama",
    });
  }
  return c.json({
    models: status.models.map((m) => ({
      name: m.id,
      capabilities: m.capabilities ?? [],
    })),
  });
});
