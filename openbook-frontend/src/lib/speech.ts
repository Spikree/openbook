/**
 * Turn a Markdown answer into what should be heard: no citation brackets,
 * link targets, code or formatting symbols. Structure becomes pauses —
 * headings and list items end in a full stop so the voice breathes there.
 */
export function speakableText(markdown: string): string {
  return (
    markdown
      // code is noise when spoken
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]*)`/g, "$1")
      // [file — Page 12] citations are for the eye, not the ear
      .replace(
        /\[[^[\]\n]+?\s+[—–-]\s+(?:Page|Pages|p\.|pp\.)\s*\d+(?:\s*[-–]\s*\d+)?\]/gi,
        "",
      )
      // images, then links → their text; bare URLs dropped
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/<[^>]+>/g, "")
      // line-anchored patterns use [ \t], not \s: with the m flag, \s would
      // swallow the line break and glue neighbouring lines together
      // tables: separator rows go; each row is read as one sentence
      .replace(/^[ \t]*\|?[ \t:|-]*-[ \t:|-]*$/gm, "")
      .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, row: string) => {
        const cells = row
          .split("|")
          .map((c) => c.trim())
          .filter(Boolean);
        return cells.length ? `${cells.join(", ")}.` : "";
      })
      // headings and list items become sentences
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm, "$1.")
      .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.+)$/gm, "$1.")
      .replace(/^[ \t]*>[ \t]?/gm, "")
      // emphasis markers
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/(?<!\w)__(.+?)__(?!\w)/g, "$1")
      .replace(/\*(\S(?:.*?\S)?)\*/g, "$1")
      // underscores only at word edges, so snake_case names survive
      .replace(/(?<!\w)_(\S(?:.*?\S)?)_(?!\w)/g, "$1")
      .replace(/~~(.+?)~~/g, "$1")
      // a paragraph break is a pause even without closing punctuation
      .replace(/([^.!?:;,\s])[ \t]*\n[ \t]*\n/g, "$1.\n\n")
      // tidy what the removals left behind
      .replace(/\(\s*\)/g, "")
      .replace(/\s+([.,;:!?])/g, "$1")
      .replace(/([.!?])\.+/g, "$1")
      .replace(/(^|[.!?]\s*)[,;]\s*/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/**
 * Sentence-sized chunks, so the first one is ready to play in about a
 * second. Short sentences are merged to keep the pacing natural; anything
 * longer than `max` is broken at a comma or space.
 */
export function speechChunks(text: string, target = 220, max = 480): string[] {
  // a boundary is end punctuation followed by a space, so "notes.pdf" and
  // "3.5" stay whole
  const sentences = text.split(/(?<=[.!?]["')\]]?)\s+/);
  const pieces: string[] = [];
  for (const raw of sentences) {
    let s = raw.trim();
    while (s.length > max) {
      const window = s.slice(0, max);
      const cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf(" "));
      const at = cut > max / 2 ? cut + 1 : max;
      pieces.push(s.slice(0, at).trim());
      s = s.slice(at).trim();
    }
    if (s) pieces.push(s);
  }

  const chunks: string[] = [];
  for (const piece of pieces) {
    const last = chunks.length - 1;
    if (last >= 0 && chunks[last].length + piece.length + 1 <= target) {
      chunks[last] += ` ${piece}`;
    } else {
      chunks.push(piece);
    }
  }
  return chunks;
}
