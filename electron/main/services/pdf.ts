import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { extractText, getDocumentProxy } from "unpdf";

export interface PdfPage {
  pageNumber: number;
  content: string;
}

export interface ParsedPdf {
  /** full text, pages joined — mirrors the old `documents.content` column */
  content: string;
  pages: PdfPage[];
}

/**
 * Port of pdf_service.extract_text + extract_pages. pdfplumber returned one
 * string per page and dropped blank pages; unpdf's mergePages:false gives the
 * same per-page array, so page numbers stay 1-indexed and citation-stable.
 */
export async function parsePdf(bytes: Uint8Array): Promise<ParsedPdf> {
  // pdf.js takes ownership of the buffer it is given and detaches it, which
  // silently zeroes the caller's view (byteLength -> 0). Hand it a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });

  const pages: PdfPage[] = [];
  for (const [i, raw] of text.entries()) {
    const content = raw.trim();
    if (content) pages.push({ pageNumber: i + 1, content });
  }

  return {
    content: pages.map((p) => p.content).join("\n").trim(),
    pages,
  };
}

/** Port of pdf_service.save_upload. Returns [id, absolute path]. */
export function saveUpload(
  uploadsDir: string,
  bytes: Uint8Array,
  filename: string,
): [string, string] {
  mkdirSync(uploadsDir, { recursive: true });
  const id = randomUUID();
  const ext = filename.split(".").pop() ?? "pdf";
  const filePath = join(uploadsDir, `${id}.${ext}`);
  writeFileSync(filePath, bytes);
  return [id, filePath];
}
