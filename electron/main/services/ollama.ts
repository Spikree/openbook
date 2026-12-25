/**
 * Port of app/services/ollama_service.py.
 *
 * Behaviour is deliberately identical to the Python original, including the
 * word-by-word replay of a non-streamed response — phase 2 reworks this behind
 * the LLMProvider interface. The one thing dropped is the
 * localhost -> host.docker.internal rewriting, which only existed because the
 * backend ran in a container.
 */

import { CITATION_RULES, PRINCIPLES, RESPONSE_RULES } from "./prompts.js";

const DEFAULT_URL = "http://localhost:11434";
const DEFAULT_MODEL = "llama3.2";

const OLLAMA_TOOLS = `You have access to tools to help students learn better. Use them proactively when appropriate:
- Use simplify_text when a passage seems complex or the student asks to simplify
- Use define_term when a technical term appears or the student asks to define something
- Use explain_concept when a concept needs deeper clarification or the student asks to explain
- Use generate_flashcards when the student wants to study or test themselves
- Use generate_exam when the student wants exam practice
- Use generate_mcq when the student wants multiple choice practice`;

const OLLAMA_TOOLS_ONLY = `IMPORTANT: You ONLY have access to these exact tools: simplify_text, define_term, explain_concept, generate_flashcards, generate_exam, generate_mcq. Never attempt to call any other tool including search_tool, google:search, web_search or any external service. If asked something you cannot answer from the document context, just respond in plain text without calling any tool.`;

/** Ollama's prompt: the shared persona plus its own six function tools. */
export const SYSTEM_PROMPT = [
  PRINCIPLES,
  OLLAMA_TOOLS,
  CITATION_RULES,
  RESPONSE_RULES,
  OLLAMA_TOOLS_ONLY,
].join("\n\n");

const TOOLS = [
  {
    type: "function",
    function: {
      name: "simplify_text",
      description:
        "Simplify a complex passage to a lower reading level so it is easier to understand for students with learning disabilities",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "The complex text to simplify" },
          reading_level: {
            type: "string",
            enum: ["beginner", "intermediate", "advanced"],
            description: "The target reading level",
          },
        },
        required: ["text", "reading_level"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "define_term",
      description: "Define a technical or complex term in simple language",
      parameters: {
        type: "object",
        properties: {
          term: { type: "string", description: "The term to define" },
          context: {
            type: "string",
            description: "The context in which the term appears",
          },
        },
        required: ["term"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "explain_concept",
      description:
        "Explain a concept in simple terms using analogies and examples",
      parameters: {
        type: "object",
        properties: {
          concept: { type: "string", description: "The concept to explain" },
          context: {
            type: "string",
            description: "Additional context from the document",
          },
        },
        required: ["concept"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_flashcards",
      description:
        "Generate flashcards from a passage or topic to help the student study",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "The topic or passage to generate flashcards from",
          },
          count: {
            type: "integer",
            description: "Number of flashcards to generate",
            default: 5,
          },
        },
        required: ["topic"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_exam",
      description: "Generate exam style questions from a topic or passage",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "The topic or passage to generate exam questions from",
          },
          count: {
            type: "integer",
            description: "Number of questions to generate",
            default: 5,
          },
        },
        required: ["topic"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_mcq",
      description: "Generate multiple choice questions from a topic or passage",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "The topic or passage to generate MCQ from",
          },
          count: {
            type: "integer",
            description: "Number of questions to generate",
            default: 5,
          },
        },
        required: ["topic"],
      },
    },
  },
] as const;

const KNOWN_TOOLS = new Set([
  "simplify_text",
  "define_term",
  "explain_concept",
  "generate_flashcards",
  "generate_exam",
  "generate_mcq",
]);

export interface OllamaConfig {
  url?: string | null;
  model?: string | null;
}

export interface ChatMessage {
  role: string;
  content: string;
  images?: string[];
}

const resolve = (cfg: OllamaConfig) => ({
  url: cfg.url || DEFAULT_URL,
  model: cfg.model || DEFAULT_MODEL,
});

const systemContent = (context: string) =>
  context ? `${SYSTEM_PROMPT}\n\nDOCUMENT CONTEXT:\n${context}` : SYSTEM_PROMPT;

async function executeTool(
  name: string,
  args: Record<string, any>,
  context: string,
  cfg: OllamaConfig,
): Promise<string> {
  switch (name) {
    case "simplify_text":
      return generate(
        `Simplify this text to ${args.reading_level ?? "beginner"} level:\n\n${args.text}`,
        context,
        cfg,
      );
    case "define_term":
      return generate(
        `Define '${args.term}' in simple language. Context: ${args.context ?? ""}`,
        context,
        cfg,
      );
    case "explain_concept":
      return generate(
        `Explain '${args.concept}' using simple language, analogies and examples. Context: ${args.context ?? ""}`,
        context,
        cfg,
      );
    case "generate_flashcards":
      return generate(
        `Generate ${args.count ?? 5} flashcards about '${args.topic}'. Return ONLY a JSON array: [{"front": "question", "back": "answer"}]`,
        context,
        cfg,
      );
    case "generate_exam":
      return generate(
        `Generate ${args.count ?? 5} exam questions about '${args.topic}'. Return ONLY a JSON array: [{"question": "...", "answer": "..."}]`,
        context,
        cfg,
      );
    case "generate_mcq":
      return generate(
        `Generate ${args.count ?? 5} MCQ questions about '${args.topic}'. Return ONLY a JSON array: [{"question": "...", "options": ["A", "B", "C", "D"], "correct_index": 0}]`,
        context,
        cfg,
      );
    default:
      return "Tool not found";
  }
}

export async function* streamChat(
  messages: ChatMessage[],
  context = "",
  cfg: OllamaConfig = {},
  /** rules for this request only */
  extraRules = "",
): AsyncGenerator<string> {
  const { url, model } = resolve(cfg);
  const current: any[] = [
    {
      role: "system",
      content: [extraRules, systemContent(context)].filter(Boolean).join("\n\n"),
    },
    ...messages,
  ];

  const MAX_ITERATIONS = 3;
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const res = await fetch(`${url}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: current,
        tools: TOOLS,
        stream: false,
        options: { num_ctx: 16384 },
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`Ollama returned ${res.status}`);

    const data: any = await res.json();
    const msg = data.message ?? {};

    if (msg.tool_calls?.length) {
      current.push(msg);
      for (const call of msg.tool_calls) {
        const name = call.function.name;
        if (!KNOWN_TOOLS.has(name)) {
          current.push({ role: "tool", content: `Tool ${name} not found` });
          continue;
        }
        const rawArgs = call.function.arguments;
        const args =
          typeof rawArgs === "string" ? JSON.parse(rawArgs) : (rawArgs ?? {});
        yield `\n\n*Using ${name}...*\n\n`;
        const result = await executeTool(name, args, context, cfg);
        yield result;
        current.push({ role: "tool", content: result });
      }
    } else {
      const content: string = msg.content ?? "";
      if (content) {
        for (const word of content.split(" ")) yield `${word} `;
      }
      break;
    }
  }
}

export async function generate(
  prompt: string,
  context = "",
  cfg: OllamaConfig = {},
): Promise<string> {
  const { url, model } = resolve(cfg);
  const fullPrompt = `${systemContent(context)}\n\nTASK:\n${prompt}\n\nRespond only with the requested content, no preamble.`;

  const res = await fetch(`${url}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      prompt: fullPrompt,
      stream: false,
      options: { num_ctx: 16384 },
    }),
    signal: AbortSignal.timeout(300_000),
  });
  if (!res.ok) throw new Error(`Ollama returned ${res.status}`);

  const data: any = await res.json();
  return data.response;
}

export async function listModels(cfg: OllamaConfig = {}) {
  const { url } = resolve(cfg);
  const res = await fetch(`${url}/api/tags`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Ollama returned ${res.status}`);
  const data: any = await res.json();

  return Promise.all(
    (data.models ?? []).map(async (m: any) => {
      let capabilities: string[] = [];
      try {
        const show = await fetch(`${url}/api/show`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: m.name }),
          signal: AbortSignal.timeout(10_000),
        });
        capabilities = ((await show.json()) as any).capabilities ?? [];
      } catch {
        capabilities = [];
      }
      return {
        name: m.name,
        size: m.size ?? 0,
        modified_at: m.modified_at,
        capabilities,
      };
    }),
  );
}
