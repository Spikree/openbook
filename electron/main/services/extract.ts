import { readFileSync } from "node:fs";
import mammoth from "mammoth";

import { parsePdf, type PdfPage } from "./pdf.js";
import type { FileKind } from "./library.js";

/** Lines per pseudo-page for formats that have no real pagination. */
const LINES_PER_PSEUDO_PAGE = 100;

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
): Promise<PdfPage[]> {
  switch (kind) {
    case "pdf": {
      return (await parsePdf(readFileSync(absPath))).pages;
    }
    case "docx": {
      const { value } = await mammoth.extractRawText({ path: absPath });
      return paginate(value);
    }
    case "text": {
      return paginate(readFileSync(absPath, "utf8"));
    }
  }
}
