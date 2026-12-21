import { readFileSync } from "node:fs";
import mammoth from "mammoth";

import { parsePdf, type PdfPage } from "./pdf.js";
import type { FileKind } from "./library.js";

/** Lines per pseudo-page for formats that have no real pagination. */
const LINES_PER_PSEUDO_PAGE = 100;

export interface Extraction {
  pages: PdfPage[];
  /**
   * Whether a plaintext mirror is needed in the agent workspace. PDFs and docx
   * are opaque to Codex; text files are not, and the agent reads the original.
   */
  needsMirror: boolean;
}

/** Split unpaginated text into stable, citable blocks. */
function paginate(text: string): PdfPage[] {
  const lines = text.split(/\r?\n/);
  const pages: PdfPage[] = [];

  for (let i = 0; i < lines.length; i += LINES_PER_PSEUDO_PAGE) {
    const content = lines.slice(i, i + LINES_PER_PSEUDO_PAGE).join("\n").trim();
    if (content) {
      pages.push({ pageNumber: pages.length + 1, content });
    }
  }
  return pages;
}

export async function extractFile(
  absPath: string,
  kind: FileKind,
): Promise<Extraction> {
  switch (kind) {
    case "pdf": {
      const { pages } = await parsePdf(readFileSync(absPath));
      return { pages, needsMirror: true };
    }
    case "docx": {
      const { value } = await mammoth.extractRawText({ path: absPath });
      return { pages: paginate(value), needsMirror: true };
    }
    case "text": {
      // agents read these directly; the pages are only for Ollama's context
      return { pages: paginate(readFileSync(absPath, "utf8")), needsMirror: false };
    }
  }
}
