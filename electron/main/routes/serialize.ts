import type {
  DocumentRow,
  ExamSessionRow,
  FlashcardRow,
  LibraryRootRow,
  MCQSessionRow,
  MessageRow,
  NoteRow,
  OpenBookRow,
  SummaryRow,
  VideoRow,
} from "../db/schema.js";
import { canOpenFolder } from "../services/library.js";

/**
 * The renderer reads snake_case (see openBookStore.ts), so drizzle's camelCase
 * rows are mapped explicitly rather than shipped raw.
 */

export const serializeOpenBook = (r: OpenBookRow) => ({
  id: r.id,
  name: r.name,
  created_at: r.createdAt.toISOString(),
  updated_at: r.updatedAt.toISOString(),
});

export const serializeRoot = (r: LibraryRootRow) => ({
  id: r.id,
  openbook_id: r.openbookId,
  path: r.path,
  kind: r.kind,
  available: canOpenFolder(r.path),
  added_at: r.addedAt.toISOString(),
});

export const serializeDocument = (r: DocumentRow) => ({
  id: r.id,
  openbook_id: r.openbookId,
  root_id: r.rootId,
  name: r.name,
  rel_path: r.relPath,
  kind: r.kind,
  size: r.size,
  included: !r.excluded,
  modified_at: r.modifiedAt.toISOString(),
  indexed_at: r.indexedAt.toISOString(),
});

export const serializeNote = (r: NoteRow) => ({
  id: r.id,
  openbook_id: r.openbookId,
  title: r.title,
  content: r.content,
  created_at: r.createdAt.toISOString(),
  updated_at: r.updatedAt.toISOString(),
});

export const serializeMessage = (r: MessageRow) => ({
  id: r.id,
  openbook_id: r.openbookId,
  role: r.role,
  content: r.content,
  image: r.image,
  tools: r.tools ?? [],
  created_at: r.createdAt.toISOString(),
});

export const serializeFlashcard = (r: FlashcardRow) => ({
  id: r.id,
  openbook_id: r.openbookId,
  front: r.front,
  back: r.back,
  interval: r.interval,
  ease_factor: r.easeFactor,
  due_date: r.dueDate.toISOString(),
  created_at: r.createdAt.toISOString(),
});

export const serializeSummary = (r: SummaryRow) => ({
  id: r.id,
  openbook_id: r.openbookId,
  document_id: r.documentId,
  content: r.content,
  created_at: r.createdAt.toISOString(),
});

// question/answer payloads are stored in the renderer's own shape, so they
// pass through as-is; only the row metadata is mapped
export const serializeExamSession = (r: ExamSessionRow) => ({
  id: r.id,
  openbook_id: r.openbookId,
  questions: r.questions,
  result: r.result ?? null,
  created_at: r.createdAt.toISOString(),
  updated_at: r.updatedAt.toISOString(),
});

export const serializeMCQSession = (r: MCQSessionRow) => ({
  id: r.id,
  openbook_id: r.openbookId,
  questions: r.questions,
  created_at: r.createdAt.toISOString(),
  updated_at: r.updatedAt.toISOString(),
});

export const serializeVideo = (r: VideoRow) => ({
  id: r.id,
  openbook_id: r.openbookId,
  title: r.title,
  scenes: r.scenes,
  created_at: r.createdAt.toISOString(),
});
