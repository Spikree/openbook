import { relations } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  unique,
} from "drizzle-orm/sqlite-core";

const now = () => new Date();

export interface ToolActivity {
  name: string;
  summary: string;
}

export interface ExamQuestion {
  id: string;
  question: string;
  answer: string;
  userAnswer: string;
}

export interface MCQQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  selectedIndex: number | null;
}

/** One part of a narrated explanation. */
export interface VideoScene {
  id: string;
  heading: string;
  /** a few key words, in the order the narration mentions them */
  points: string[];
  /** Mermaid text, drawn by the renderer */
  diagram: string | null;
  narration: string;
  source: { file: string; page: number | null } | null;
}

export const openbooks = sqliteTable("openbooks", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(now),
});

/**
 * A folder an OpenBook draws material from. Exactly one "managed" root is
 * created per OpenBook (uploads land there); "linked" roots are absolute paths
 * the user chose with the native picker and are read in place.
 */
export const libraryRoots = sqliteTable(
  "library_roots",
  {
    id: text("id").primaryKey(),
    openbookId: text("openbook_id")
      .notNull()
      .references(() => openbooks.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    kind: text("kind", { enum: ["managed", "linked"] }).notNull(),
    addedAt: integer("added_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
  },
  (t) => [
    index("library_roots_openbook_idx").on(t.openbookId),
    unique("library_roots_unique_path").on(t.openbookId, t.path),
  ],
);

/**
 * A file discovered under one of the OpenBook's roots. `id` is derived from the
 * absolute path, so rescanning keeps ids stable and chunks can be replaced
 * in place rather than duplicated.
 */
export const documents = sqliteTable(
  "documents",
  {
    id: text("id").primaryKey(),
    openbookId: text("openbook_id")
      .notNull()
      .references(() => openbooks.id, { onDelete: "cascade" }),
    rootId: text("root_id")
      .notNull()
      .references(() => libraryRoots.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** path relative to its root — what citations and the UI display */
    relPath: text("rel_path").notNull(),
    absPath: text("abs_path").notNull(),
    kind: text("kind", { enum: ["pdf", "docx", "text"] }).notNull(),
    size: integer("size").notNull().default(0),
    content: text("content").notNull().default(""),
    /** No longer written: text copies are placed by box.ts from the chunks. */
    mirrorPath: text("mirror_path"),
    /**
     * Unticked in the library panel. Stored as an exclusion rather than a
     * selection so files that appear in a linked folder later start ticked.
     * The indexer's upsert never touches this column, so rescans preserve it.
     */
    excluded: integer("excluded", { mode: "boolean" }).notNull().default(false),
    /** source mtime at index time — lets a rescan skip unchanged files */
    modifiedAt: integer("modified_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
    indexedAt: integer("indexed_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
  },
  (t) => [
    index("documents_openbook_idx").on(t.openbookId),
    index("documents_root_idx").on(t.rootId),
  ],
);

export const chunks = sqliteTable(
  "chunks",
  {
    id: text("id").primaryKey(),
    documentId: text("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    openbookId: text("openbook_id")
      .notNull()
      .references(() => openbooks.id, { onDelete: "cascade" }),
    pageNumber: integer("page_number").notNull(),
    content: text("content").notNull(),
  },
  (t) => [
    index("chunks_document_idx").on(t.documentId),
    index("chunks_openbook_idx").on(t.openbookId),
  ],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    openbookId: text("openbook_id")
      .notNull()
      .references(() => openbooks.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    /** base64 image the student attached, for vision models */
    image: text("image"),
    /** files the agent read or searched while answering */
    tools: text("tools", { mode: "json" }).$type<ToolActivity[]>(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
  },
  (t) => [index("messages_openbook_idx").on(t.openbookId)],
);

export const flashcards = sqliteTable(
  "flashcards",
  {
    id: text("id").primaryKey(),
    openbookId: text("openbook_id")
      .notNull()
      .references(() => openbooks.id, { onDelete: "cascade" }),
    front: text("front").notNull(),
    back: text("back").notNull(),
    interval: integer("interval").notNull().default(1),
    easeFactor: real("ease_factor").notNull().default(2.5),
    dueDate: integer("due_date", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
  },
  (t) => [index("flashcards_openbook_idx").on(t.openbookId)],
);

/**
 * A summary covers whatever was ticked when it was generated, not one file,
 * so `document_id` is optional and removing a file must not delete it.
 */
export const summaries = sqliteTable(
  "summaries",
  {
    id: text("id").primaryKey(),
    openbookId: text("openbook_id")
      .notNull()
      .references(() => openbooks.id, { onDelete: "cascade" }),
    documentId: text("document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    content: text("content").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
  },
  (t) => [index("summaries_openbook_idx").on(t.openbookId)],
);

/**
 * A generated exam plus the student's attempt at it. Questions and the marking
 * result are always read and written whole, so they are JSON columns rather
 * than child tables.
 */
export const examSessions = sqliteTable(
  "exam_sessions",
  {
    id: text("id").primaryKey(),
    openbookId: text("openbook_id")
      .notNull()
      .references(() => openbooks.id, { onDelete: "cascade" }),
    questions: text("questions", { mode: "json" })
      .notNull()
      .$type<ExamQuestion[]>(),
    result: text("result", { mode: "json" }).$type<unknown>(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
  },
  (t) => [index("exam_sessions_openbook_idx").on(t.openbookId)],
);

/** A generated MCQ set, with the option the student picked for each question. */
export const mcqSessions = sqliteTable(
  "mcq_sessions",
  {
    id: text("id").primaryKey(),
    openbookId: text("openbook_id")
      .notNull()
      .references(() => openbooks.id, { onDelete: "cascade" }),
    questions: text("questions", { mode: "json" })
      .notNull()
      .$type<MCQQuestion[]>(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
  },
  (t) => [index("mcq_sessions_openbook_idx").on(t.openbookId)],
);

/**
 * A narrated explanation. It is saved as a script, not a video file: the
 * renderer draws the scenes and reads them aloud as it plays.
 */
export const videos = sqliteTable(
  "videos",
  {
    id: text("id").primaryKey(),
    openbookId: text("openbook_id")
      .notNull()
      .references(() => openbooks.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    scenes: text("scenes", { mode: "json" }).notNull().$type<VideoScene[]>(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
  },
  (t) => [index("videos_openbook_idx").on(t.openbookId)],
);

export const notes = sqliteTable(
  "notes",
  {
    id: text("id").primaryKey(),
    openbookId: text("openbook_id")
      .notNull()
      .references(() => openbooks.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    content: text("content").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(now),
  },
  (t) => [index("notes_openbook_idx").on(t.openbookId)],
);

/**
 * A user-added OpenAI-compatible endpoint (OpenRouter, OpenAI, Groq, LM Studio…).
 * The API key is encrypted with Electron safeStorage (the OS keychain on
 * macOS) and never leaves the main process.
 */
export const customProviders = sqliteTable("custom_providers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  baseUrl: text("base_url").notNull(),
  apiKeyEncrypted: text("api_key_encrypted"),
  badge: text("badge", { enum: ["local", "cloud"] }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(now),
});

export const openbooksRelations = relations(openbooks, ({ many }) => ({
  libraryRoots: many(libraryRoots),
  documents: many(documents),
  messages: many(messages),
  flashcards: many(flashcards),
  summaries: many(summaries),
  examSessions: many(examSessions),
  mcqSessions: many(mcqSessions),
  videos: many(videos),
  notes: many(notes),
}));

export const documentsRelations = relations(documents, ({ one, many }) => ({
  openbook: one(openbooks, {
    fields: [documents.openbookId],
    references: [openbooks.id],
  }),
  chunks: many(chunks),
}));

export const chunksRelations = relations(chunks, ({ one }) => ({
  document: one(documents, {
    fields: [chunks.documentId],
    references: [documents.id],
  }),
}));

export type OpenBookRow = typeof openbooks.$inferSelect;
export type LibraryRootRow = typeof libraryRoots.$inferSelect;
export type DocumentRow = typeof documents.$inferSelect;
export type ChunkRow = typeof chunks.$inferSelect;
export type NoteRow = typeof notes.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type FlashcardRow = typeof flashcards.$inferSelect;
export type SummaryRow = typeof summaries.$inferSelect;
export type ExamSessionRow = typeof examSessions.$inferSelect;
export type MCQSessionRow = typeof mcqSessions.$inferSelect;
export type VideoRow = typeof videos.$inferSelect;
export type CustomProviderRow = typeof customProviders.$inferSelect;
