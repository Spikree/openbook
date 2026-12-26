/** What follows a finished box or label in a flowchart. */
const AFTER = String.raw`(?=[ \t]*(?:$|;|&|:::|--|==|-\.|<|~~~))`;

const isFlowchart = (source: string) => /^\s*(?:flowchart|graph)\b/m.test(source);

/**
 * Colours chosen by the AI are dropped. It cannot see the student's theme, so
 * they are how a diagram ends up with pale text on a pale box.
 */
export const withoutColours = (source: string) =>
  /^\s*(?:flowchart|graph|stateDiagram|classDiagram|erDiagram)\b/m.test(source)
    ? source.replace(/^[ \t]*(?:style|classDef|linkStyle)[ \t].*$/gm, "")
    : source;

/**
 * The mistake AIs make most: brackets or quotes inside a label that is not
 * quoted, as in `A[Light (energy)]`. Returns the text with labels quoted, or
 * null when there is nothing to try. Only for text that failed to draw.
 */
export function withQuotedLabels(source: string): string | null {
  if (!isFlowchart(source)) return null;
  const quote = (label: string) =>
    `"${label.trim().replace(/^"|"$/g, "").replace(/"/g, "#quot;")}"`;

  // brackets given escaped; `notAfter` rules out shapes with two, like ((this))
  const box = (open: string, close: string, notAfter: string) =>
    new RegExp(String.raw`([\w-]+)${open}(?![${notAfter}])(.+?)${close}${AFTER}`, "g");
  const fixed = source
    .split("\n")
    .map((line) => {
      if (/^\s*(?:subgraph|click|%%)/.test(line)) return line;
      return line
        .replace(/\|([^|]+)\|/g, (_, label: string) => `|${quote(label)}|`)
        .replace(box("\\[", "\\]", "[(/\\\\"), (_, id, l) => `${id}[${quote(l)}]`)
        .replace(box("\\{", "\\}", "{"), (_, id, l) => `${id}{${quote(l)}}`)
        .replace(box("\\(", "\\)", "(["), (_, id, l) => `${id}(${quote(l)})`);
    })
    .join("\n");
  return fixed === source ? null : fixed;
}

export const isTimeline = (source: string) => /^\s*timeline\b/m.test(source);

/**
 * The same diagram running the other way, to try when it does not fit: a
 * timeline down the page, or a flowchart turned on its side. Null for
 * anything else.
 */
export function turned(source: string): string | null {
  const other = source
    .replace(/^(\s*timeline)[ \t]*$/m, "$1 TD")
    .replace(
      /^(\s*(?:flowchart|graph))[ \t]+(TD|TB|LR)\b/m,
      (_, start: string, way: string) => `${start} ${way === "LR" ? "TD" : "LR"}`,
    );
  return other === source ? null : other;
}
