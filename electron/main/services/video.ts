import { randomUUID } from "node:crypto";

import type { VideoScene } from "../db/schema.js";

/**
 * "Explain as video". The AI writes a script of short scenes; the app draws
 * the pictures and reads the words aloud, so any provider can make one.
 */

const MAX_SCENES = 10;
const MAX_POINTS = 4;

export const videoPrompt = (material: string, topic: string) =>
  `Write the script of a short narrated video for a student with learning difficulties. ${
    topic
      ? `It explains this, using ${material}: "${topic.replace(/\s+/g, " ")}"`
      : `It explains the most important ideas in ${material}.`
  }

The video is 5 to 8 scenes, shown one after another. In each scene a voice reads the narration aloud while the screen shows a heading, a few key words and a picture.

How to write it:
- Teach one idea per scene, starting from the basics. The first scene says what this is and why it matters. The last one sums up what to remember.
- "narration": 2 to 4 short sentences in plain, friendly words. Explain any new word when it first comes up. It is heard, not read, so write out symbols and formulas as words ("carbon dioxide", not "CO2") and leave out page numbers, file names and brackets.
- "heading": up to 6 words.
- "points": 2 to 4 key phrases of up to 6 words each, in the order the narration gets to them.
- "diagram": a small Mermaid picture of what the narration says, or null when a picture would not help. Most scenes should have one. Use "flowchart LR" for steps, causes and parts of something, "timeline" for events in order, or "mindmap" for an overview. At most 6 boxes, with 1 to 4 words in each. Put \\n between its lines. Leave quotes and brackets out of the labels, and do not set colours or styles.
- "source": the file and page the scene is based on, copied from the [Document Name — Page X] marker in the material.
- Use only facts from the material. If it does not cover what the student asked about at all, return {"not_covered": true} instead.

Return ONLY a JSON object in this exact format, no other text, no backticks:
{
  "title": "How Plants Make Food",
  "scenes": [
    {
      "heading": "Leaves catch sunlight",
      "points": ["Green chlorophyll", "Catches light", "Makes sugar"],
      "diagram": "flowchart LR\\n  A[Sunlight] --> B[Leaf]\\n  B -->|makes| C[Sugar]",
      "narration": "Leaves are green because of something called chlorophyll. Its job is to catch sunlight. The plant uses that light to make its own sugar.",
      "source": {"file": "biology/week1.pdf", "page": 3}
    }
  ]
}`;

const words = (value: unknown) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";

function readDiagram(value: unknown): string | null {
  const text = Array.isArray(value) ? value.join("\n") : value;
  if (typeof text !== "string") return null;
  const source = text
    .replace(/^\s*```(?:mermaid)?[ \t]*\n?/i, "")
    .replace(/\n?```\s*$/, "")
    .trim();
  return source && source !== "null" ? source : null;
}

/**
 * The file has to be one the AI was given: a scene that names any other shows
 * no source, rather than sending the student to a page that does not exist.
 */
function readSource(value: unknown, files: string[]): VideoScene["source"] {
  const given = (value ?? {}) as { file?: unknown; page?: unknown };
  // agents read PDFs and Word files as text copies, "text/week1.pdf.md"
  const name = words(given.file).replace(/^\[|\]$/g, "").replace(/\\/g, "/");
  if (!name) return null;
  const base = (path: string) => path.split("/").pop()!.toLowerCase();
  const same = files.filter((f) =>
    [base(f), `${base(f)}.md`].includes(base(name)),
  );
  const file =
    files.find((f) => f === name) ??
    same.find((f) => name.includes(f)) ??
    (same.length === 1 ? same[0] : undefined);
  if (!file) return null;
  const page = parseInt(String(given.page ?? ""), 10);
  return { file, page: page > 0 ? page : null };
}

/** Tidies what the AI wrote. Null when there is nothing worth playing. */
export function readVideo(
  parsed: unknown,
  files: string[],
): { title: string; scenes: VideoScene[] } | "not covered" | null {
  if (!parsed || typeof parsed !== "object") return null;
  const video = parsed as Record<string, unknown>;
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(video.scenes)
      ? video.scenes
      : [];

  const scenes = list
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
    .map((s) => ({
      id: randomUUID(),
      heading: words(s.heading),
      points: (Array.isArray(s.points) ? s.points : [])
        .map(words)
        .filter(Boolean)
        .slice(0, MAX_POINTS),
      diagram: readDiagram(s.diagram),
      narration: words(s.narration),
      source: readSource(s.source, files),
    }))
    .filter((s) => s.narration)
    .slice(0, MAX_SCENES);

  if (!scenes.length) return video.not_covered === true ? "not covered" : null;
  return { title: words(video.title) || scenes[0].heading || "Video", scenes };
}
