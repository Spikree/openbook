import type { MermaidConfig } from "mermaid";
import dyslexiaFontUrl from "@fontsource/opendyslexic/files/opendyslexic-latin-400-normal.woff2?url";
import { distinctColors, hslVarToHex } from "./colors";
import { isTimeline, turned, withoutColours, withQuotedLabels } from "./diagramSource";

export type Drawing =
  | { ok: true; src: string; width: number; height: number; alt: string }
  | { ok: false };

export interface DiagramLook {
  dark: boolean;
  dyslexiaFont: boolean;
  fontSize: number;
}

/** What diagram text may not change. Mermaid already locks its safety settings. */
const LOCKED = [
  "theme",
  "themeVariables",
  "themeCSS",
  "darkMode",
  "look",
  "fontFamily",
  "fontSize",
];

// Mermaid is large, so it is loaded with the first diagram
let library: Promise<typeof import("mermaid").default> | null = null;
function loadMermaid() {
  library ??= import("mermaid").then(
    ({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        // no links to other sites
        securityLevel: "stricter",
        secure: LOCKED,
      });
      return mermaid;
    },
    (err) => {
      library = null; // so the next diagram tries again
      throw err;
    },
  );
  return library;
}

const DYSLEXIA_FAMILY = "OpenBookDyslexic";
let dyslexiaFace: Promise<string> | null = null;
/**
 * An image cannot use the page's web fonts, so the font goes inside it. The
 * page gets the same font for Mermaid to measure text with.
 */
function loadDyslexiaFont(): Promise<string> {
  dyslexiaFace ??= (async () => {
    const bytes = await (await fetch(dyslexiaFontUrl)).arrayBuffer();
    document.fonts.add(await new FontFace(DYSLEXIA_FAMILY, bytes).load());
    let binary = "";
    for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
    return `<style>@font-face{font-family:${DYSLEXIA_FAMILY};src:url(data:font/woff2;base64,${btoa(binary)}) format("woff2")}</style>`;
  })().catch((err) => {
    dyslexiaFace = null;
    throw err;
  });
  return dyslexiaFace;
}

function themeConfig(source: string, look: DiagramLook): MermaidConfig {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) =>
    hslVarToHex(css.getPropertyValue(`--${name}`)) ?? "#808080";
  const text = color("foreground");
  const fill = color("muted");
  const panel = color("card");
  const primary = color("primary");
  const line = color("muted-foreground");

  // pie slices, and the branches of mind maps and timelines
  const hue = parseFloat(css.getPropertyValue("--primary")) || 0;
  const parts: Record<string, string> = {};
  distinctColors(hue, 12, look.dark, isTimeline(source)).forEach((part, i) => {
    parts[`pie${i + 1}`] = part;
    parts[`cScale${i}`] = part;
    parts[`cScaleInv${i}`] = part;
    parts[`cScaleLabel${i}`] = text;
    if (i < 8) {
      parts[`git${i}`] = part;
      parts[`gitBranchLabel${i}`] = text;
    }
  });

  return {
    theme: "base",
    darkMode: look.dark,
    // or an arrow can run through the title
    groupTitlePosition: "auto",
    fontFamily: look.dyslexiaFont
      ? `${DYSLEXIA_FAMILY}, sans-serif`
      : "system-ui, sans-serif",
    themeVariables: {
      fontSize: `${look.fontSize}px`,
      background: panel,
      primaryColor: fill,
      primaryTextColor: text,
      primaryBorderColor: primary,
      secondaryColor: fill,
      secondaryTextColor: text,
      secondaryBorderColor: line,
      tertiaryColor: panel,
      tertiaryTextColor: text,
      tertiaryBorderColor: line,
      lineColor: line,
      textColor: text,
      titleColor: text,
      edgeLabelBackground: panel,
      noteBkgColor: panel,
      noteTextColor: text,
      noteBorderColor: line,
      ...parts,
      pieOpacity: "1",
      pieStrokeColor: panel,
      pieOuterStrokeColor: panel,
      pieSectionTextColor: text,
      pieLegendTextColor: text,
      pieTitleTextColor: text,
    },
  };
}

/** The words in the picture, for screen readers. */
function describe(svg: string): string {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const title = doc.querySelector("title")?.textContent?.trim();
  const labels = [...doc.querySelectorAll("text")]
    .map((el) => {
      const lines = [...el.querySelectorAll("tspan")].filter(
        (t) => !t.querySelector("tspan"),
      );
      return (lines.length ? lines : [el])
        .map((t) => t.textContent?.trim())
        .filter(Boolean)
        .join(" ");
    })
    .filter(Boolean);
  return `${title || "Diagram"}: ${[...new Set(labels)].join(", ")}`;
}

/**
 * Draws a diagram as an image. The text comes from an AI that has read the
 * student's files, so it is not trusted: browsers never run scripts or load
 * outside files from an SVG shown as an image.
 *
 * `room` is the space it will be shown in, 0 for as much as it needs. One that
 * would have to shrink to fit is also tried running the other way.
 */
export async function drawDiagram(
  source: string,
  look: DiagramLook,
  room: { width: number; height: number },
): Promise<Drawing> {
  const mermaid = await loadMermaid();
  const fontStyle = look.dyslexiaFont ? await loadDyslexiaFont() : "";
  // the theme is applied by an effect that runs after the one calling this
  await new Promise((done) => setTimeout(done));

  const options = {
    config: themeConfig(source, look),
    // Mermaid turns a wide flowchart by itself, but knows nothing of height
    ...(room.width > 0 && !room.height ? { availableWidth: room.width } : {}),
  };
  const render = (text: string) => mermaid.render("diagram", text, options);

  let text = withoutColours(source);
  let result;
  try {
    result = await render(text);
  } catch {
    const fixed = withQuotedLabels(text);
    if (!fixed) return { ok: false };
    try {
      result = await render(fixed);
      text = fixed;
    } catch {
      return { ok: false };
    }
  }
  // 1 or more when it fits at full size
  const fit = ({ width, height }: { width: number; height: number }) =>
    Math.min(
      room.width > 0 ? room.width / width : Infinity,
      room.height > 0 ? room.height / height : Infinity,
    );
  const other = fit(result) < 1 && turned(text);
  if (other) {
    const next = await render(other);
    if (fit(next) > fit(result)) result = next;
  }
  const svg = result.svg.replace(/^<svg[^>]*>/, (tag) => tag + fontStyle);
  return {
    ok: true,
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    width: Math.ceil(result.width),
    height: Math.ceil(result.height),
    alt: describe(result.svg),
  };
}
