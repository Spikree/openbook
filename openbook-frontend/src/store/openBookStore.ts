import { api } from "@/api/client";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import { toast } from "sonner";

// ───────────────────────── entities ─────────────────────────

export interface ToolActivity {
  name: string;
  summary: string;
}

export interface Message {
  id: string;
  openBookId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  image?: string;
  /** files the agent read or searched to answer — empty for local models */
  tools?: ToolActivity[];
}

/** A folder an OpenBook draws material from. */
export interface LibraryRoot {
  id: string;
  openBookId: string;
  path: string;
  kind: "managed" | "linked";
  /** false while the folder cannot be opened, e.g. its drive is unplugged */
  available: boolean;
  addedAt: string;
}

/** A file discovered under one of those folders. */
export interface OpenBookDocument {
  id: string;
  openBookId: string;
  rootId: string;
  name: string;
  relPath: string;
  kind: "pdf" | "docx" | "text";
  size: number;
  /** ticked in the library panel; stored on the backend so it survives restarts */
  included: boolean;
  modifiedAt: string;
}

export interface Flashcard {
  id: string;
  openBookId: string;
  front: string;
  back: string;
  interval: number;
  easeFactor: number;
  dueDate: string;
  createdAt: string;
}

export interface MarkingResult {
  total_score: number;
  max_score: number;
  percentage: number;
  results: {
    question: string;
    user_answer: string;
    score: number;
    max_score: number;
    feedback: string;
    what_you_got_right: string;
    what_you_missed: string;
  }[];
}

export interface ExamSession {
  id: string;
  openBookId: string;
  questions: {
    id: string;
    question: string;
    answer: string;
    userAnswer: string;
  }[];
  result: MarkingResult | null;
  createdAt: string;
}

export interface MCQSession {
  id: string;
  openBookId: string;
  questions: {
    id: string;
    question: string;
    options: string[];
    correctIndex: number;
    selectedIndex: number | null;
  }[];
  createdAt: string;
}

/** One part of a video. Mirrors VideoScene in electron/main/db/schema.ts. */
export interface VideoScene {
  id: string;
  heading: string;
  points: string[];
  /** Mermaid text */
  diagram: string | null;
  narration: string;
  source: { file: string; page: number | null } | null;
}

/** A narrated explanation: a script that is drawn and read aloud as it plays. */
export interface Video {
  id: string;
  openBookId: string;
  title: string;
  scenes: VideoScene[];
  createdAt: string;
}

export interface Summary {
  id: string;
  openBookId: string;
  /** summaries cover the ticked library, so this is usually null */
  documentId: string | null;
  content: string;
  createdAt: string;
}

export interface Note {
  id: string;
  openbook_id: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface OpenBook {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  rootIds: string[];
  documentIds: string[];
  noteIds: string[];
  flashcardIds: string[];
  examSessionIds: string[];
  mcqSessionIds: string[];
  videoIds: string[];
  summaryIds: string[];
  messageIds: string[];
}

// ───────────────────────── store ─────────────────────────

interface OpenBookStore {
  openBooks: Record<string, OpenBook>;
  documents: Record<string, OpenBookDocument>;
  notes: Record<string, Note>;
  flashcards: Record<string, Flashcard>;
  roots: Record<string, LibraryRoot>;
  examSessions: Record<string, ExamSession>;
  mcqSessions: Record<string, MCQSession>;
  videos: Record<string, Video>;
  summaries: Record<string, Summary>;
  messages: Record<string, Message>;

  createOpenBook: (name: string) => Promise<OpenBook | null>;
  deleteOpenBook: (id: string) => Promise<void>;
  renameOpenBook: (id: string, name: string) => Promise<void>;

  loadOpenBooks: () => Promise<void>;

  loadLibrary: (openBookId: string) => Promise<void>;
  linkFolder: (openBookId: string, path: string) => Promise<void>;
  unlinkFolder: (openBookId: string, rootId: string) => Promise<void>;
  uploadFiles: (openBookId: string, files: File[]) => Promise<void>;
  reindexLibrary: (openBookId: string) => Promise<void>;
  removeDocument: (openBookId: string, docId: string) => Promise<void>;
  setDocumentsIncluded: (
    openBookId: string,
    docIds: string[] | "all",
    included: boolean,
  ) => Promise<void>;

  /** Chat, flashcards, exams, MCQs and summaries — fetched when a book opens. */
  loadStudy: (openBookId: string) => Promise<void>;

  /**
   * Local only: the chat route saves messages itself, so this just shows
   * them. The ids match what the backend stored.
   */
  addMessage: (
    openBookId: string,
    message: Omit<Message, "openBookId">,
  ) => void;
  clearConversation: (openBookId: string) => Promise<void>;

  generateFlashcards: (openBookId: string) => Promise<void>;
  removeFlashcard: (openBookId: string, flashcardId: string) => Promise<void>;
  removeAllFlashcards: (openBookId: string) => Promise<void>;

  /** Both resolve to the new session's id, for opening it straight away. */
  generateExam: (openBookId: string) => Promise<string>;
  generateMCQ: (openBookId: string) => Promise<string>;
  saveExamAttempt: (
    sessionId: string,
    attempt: { answers?: Record<string, string>; result?: MarkingResult | null },
  ) => Promise<void>;
  saveMCQSelections: (
    sessionId: string,
    selections: Record<string, number | null>,
  ) => Promise<void>;
  removeExamSession: (openBookId: string, sessionId: string) => Promise<void>;
  removeMCQSession: (openBookId: string, sessionId: string) => Promise<void>;

  /** Resolves to the new video's id. An empty topic covers the main ideas. */
  generateVideo: (openBookId: string, topic: string) => Promise<string>;
  removeVideo: (openBookId: string, videoId: string) => Promise<void>;

  generateSummary: (openBookId: string) => Promise<void>;
  removeSummary: (openBookId: string, summaryId: string) => Promise<void>;

  createNote: (openBookId: string, title: string) => Promise<Note>;
  updateNote: (
    noteId: string,
    data: { title?: string; content?: string },
  ) => Promise<void>;
  deleteNote: (openBookId: string, noteId: string) => Promise<void>;
  loadNotes: (openBookId: string) => Promise<void>;
}

const toastError = (message: string, err: unknown) => {
  toast.error(message, {
    description: err instanceof Error ? err.message : "Try again",
  });
};

// remove a set of ids from an entity table
const omitIds = <T>(
  table: Record<string, T>,
  ids: string[],
): Record<string, T> => {
  if (ids.length === 0) return table;
  const next = { ...table };
  ids.forEach((id) => delete next[id]);
  return next;
};

interface IndexResult {
  indexed: number;
  unchanged: number;
  removed: number;
  failed: { relPath: string; reason: string }[];
  truncated: boolean;
  /** linked folders that could not be opened; their files were kept */
  unavailable: string[];
  /** uploads only: saved under a new name because the old one was taken */
  renamed?: { from: string; to: string }[];
  /** uploads only: this exact file was already in the library */
  duplicates?: string[];
}

/** Surface what a reindex actually did, including the files it could not read. */
const reportIndex = (
  index: IndexResult | undefined,
  { announceNoChanges = false } = {},
) => {
  if (!index) return;
  const parts: string[] = [];
  if (index.indexed) parts.push(`${index.indexed} indexed`);
  if (index.removed) parts.push(`${index.removed} removed`);

  if (parts.length) toast.success(parts.join(", "));
  else if (announceNoChanges && !index.unavailable.length) {
    toast.success("Library is up to date");
  }

  // only on a rescan: the library panel already marks these folders
  if (announceNoChanges && index.unavailable.length) {
    toast.warning(
      `Could not open ${index.unavailable.join(", ")}. The files are still in your library. Reconnect the drive, then rescan.`,
    );
  }
  for (const { from, to } of index.renamed ?? []) {
    toast.info(`You already had a file called ${from}, so this one was saved as ${to}`);
  }
  if (index.duplicates?.length) {
    toast.info(`Already in your library: ${index.duplicates.join(", ")}`);
  }

  if (index.truncated) {
    toast.warning(
      "That folder is very large — only part of it was indexed. Consider linking a narrower folder.",
    );
  }
  if (index.failed?.length) {
    toast.warning(
      `Could not read ${index.failed.length} file(s): ${index.failed
        .slice(0, 3)
        .map((f) => f.relPath)
        .join(", ")}`,
    );
  }
};

/** Wire shapes — the API speaks snake_case; entities above are camelCase. */
interface RootPayload {
  id: string;
  path: string;
  kind: "managed" | "linked";
  available: boolean;
  added_at: string;
}

interface DocumentPayload {
  id: string;
  root_id: string;
  name: string;
  rel_path: string;
  kind: "pdf" | "docx" | "text";
  size: number;
  included: boolean;
  modified_at: string;
}

interface OpenBookFullPayload {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  roots?: RootPayload[];
  documents?: DocumentPayload[];
}

interface MessagePayload {
  id: string;
  role: "user" | "assistant";
  content: string;
  image: string | null;
  tools: ToolActivity[];
  created_at: string;
}

interface FlashcardPayload {
  id: string;
  front: string;
  back: string;
  interval: number;
  ease_factor: number;
  due_date: string;
  created_at: string;
}

interface ExamSessionPayload {
  id: string;
  questions: ExamSession["questions"];
  result: MarkingResult | null;
  created_at: string;
}

interface MCQSessionPayload {
  id: string;
  questions: MCQSession["questions"];
  created_at: string;
}

interface VideoPayload {
  id: string;
  title: string;
  scenes: VideoScene[];
  created_at: string;
}

interface SummaryPayload {
  id: string;
  document_id: string | null;
  content: string;
  created_at: string;
}

interface StudyPayload {
  messages: MessagePayload[];
  flashcards: FlashcardPayload[];
  exam_sessions: ExamSessionPayload[];
  mcq_sessions: MCQSessionPayload[];
  summaries: SummaryPayload[];
  videos: VideoPayload[];
}

const toMessage = (m: MessagePayload, openBookId: string): Message => ({
  id: m.id,
  openBookId,
  role: m.role,
  content: m.content,
  createdAt: m.created_at,
  ...(m.image ? { image: m.image } : {}),
  ...(m.tools?.length ? { tools: m.tools } : {}),
});

const toFlashcard = (f: FlashcardPayload, openBookId: string): Flashcard => ({
  id: f.id,
  openBookId,
  front: f.front,
  back: f.back,
  interval: f.interval,
  easeFactor: f.ease_factor,
  dueDate: f.due_date,
  createdAt: f.created_at,
});

const toExamSession = (
  e: ExamSessionPayload,
  openBookId: string,
): ExamSession => ({
  id: e.id,
  openBookId,
  questions: e.questions,
  result: e.result,
  createdAt: e.created_at,
});

const toMCQSession = (m: MCQSessionPayload, openBookId: string): MCQSession => ({
  id: m.id,
  openBookId,
  questions: m.questions,
  createdAt: m.created_at,
});

const toVideo = (v: VideoPayload, openBookId: string): Video => ({
  id: v.id,
  openBookId,
  title: v.title,
  scenes: v.scenes,
  createdAt: v.created_at,
});

const toSummary = (s: SummaryPayload, openBookId: string): Summary => ({
  id: s.id,
  openBookId,
  documentId: s.document_id,
  content: s.content,
  createdAt: s.created_at,
});

/** Put an entity in its table and append its id to the book, once. */
const upsertChild = <K extends keyof OpenBook, T extends { id: string }>(
  book: OpenBook,
  idsKey: K,
  table: Record<string, T>,
  entity: T,
) => {
  const ids = book[idsKey] as unknown as string[];
  return {
    table: { ...table, [entity.id]: entity },
    book: ids.includes(entity.id)
      ? book
      : { ...book, [idsKey]: [...ids, entity.id] },
  };
};

const toRoot = (r: RootPayload, openBookId: string): LibraryRoot => ({
  id: r.id,
  openBookId,
  path: r.path,
  kind: r.kind,
  available: r.available,
  addedAt: r.added_at,
});

const toDocument = (
  d: DocumentPayload,
  openBookId: string,
): OpenBookDocument => ({
  id: d.id,
  openBookId,
  rootId: d.root_id,
  name: d.name,
  relPath: d.rel_path,
  kind: d.kind,
  size: d.size,
  included: d.included ?? true,
  modifiedAt: d.modified_at,
});

const emptyBook = (
  id: string,
  name: string,
  createdAt?: string,
  updatedAt?: string,
): OpenBook => ({
  id,
  name,
  createdAt: createdAt ?? new Date().toISOString(),
  updatedAt: updatedAt ?? new Date().toISOString(),
  rootIds: [],
  documentIds: [],
  noteIds: [],
  flashcardIds: [],
  examSessionIds: [],
  mcqSessionIds: [],
  videoIds: [],
  summaryIds: [],
  messageIds: [],
});

export const useOpenBookStore = create<OpenBookStore>()(
  persist(
    (set, get) => ({
      openBooks: {},
      roots: {},
      documents: {},
      notes: {},
      flashcards: {},
      examSessions: {},
      mcqSessions: {},
      videos: {},
      summaries: {},
      messages: {},

      // ───────── books ─────────

      createOpenBook: async (name) => {
        try {
          const created = await api.createOpenBook(name);
          const book = emptyBook(
            created.id,
            created.name,
            created.created_at,
            created.updated_at,
          );
          set((state) => ({
            openBooks: { ...state.openBooks, [book.id]: book },
          }));
          return book;
        } catch (err) {
          toastError("Failed to create OpenBook", err);
          return null;
        }
      },

      deleteOpenBook: async (id) => {
        try {
          await api.deleteOpenBook(id);
          // normalized delete = cascade: every child id the book references
          // must be removed from its table, or we leak orphaned entities
          set((state) => {
            const book = state.openBooks[id];
            if (!book) return state;
            const { [id]: _removed, ...restBooks } = state.openBooks;
            return {
              openBooks: restBooks,
              roots: omitIds(state.roots, book.rootIds),
              documents: omitIds(state.documents, book.documentIds),
              notes: omitIds(state.notes, book.noteIds),
              flashcards: omitIds(state.flashcards, book.flashcardIds),
              examSessions: omitIds(state.examSessions, book.examSessionIds),
              mcqSessions: omitIds(state.mcqSessions, book.mcqSessionIds),
              videos: omitIds(state.videos, book.videoIds),
              summaries: omitIds(state.summaries, book.summaryIds),
              messages: omitIds(state.messages, book.messageIds),
            };
          });
        } catch (err) {
          toastError("Failed to delete OpenBook", err);
          throw err;
        }
      },

      renameOpenBook: async (id, name) => {
        try {
          await api.renameOpenBook(id, name);
          set((state) => {
            const book = state.openBooks[id];
            if (!book) return state;
            return {
              openBooks: {
                ...state.openBooks,
                [id]: { ...book, name, updatedAt: new Date().toISOString() },
              },
            };
          });
        } catch (err) {
          toastError("Failed to rename OpenBook", err);
          throw err;
        }
      },

      loadOpenBooks: async () => {
        try {
          const list = await api.getOpenBooks();
          const fullBooks = await Promise.all(
            list.map((ob: { id: string }) => api.getOpenBookFull(ob.id)),
          );
          const notesByBook = await Promise.all(
            list.map((ob: { id: string }) => api.getNotes(ob.id)),
          );

          // normalize: flatten nested API responses into entity tables
          const openBooks: Record<string, OpenBook> = {};
          const roots: Record<string, LibraryRoot> = {};
          const documents: Record<string, OpenBookDocument> = {};
          const notes: Record<string, Note> = {};

          fullBooks.forEach((ob: OpenBookFullPayload, i: number) => {
            const rootIds: string[] = [];
            (ob.roots ?? []).forEach((r) => {
              roots[r.id] = toRoot(r, ob.id);
              rootIds.push(r.id);
            });

            const documentIds: string[] = [];
            (ob.documents ?? []).forEach((d) => {
              documents[d.id] = toDocument(d, ob.id);
              documentIds.push(d.id);
            });

            const noteIds: string[] = [];
            (notesByBook[i] ?? []).forEach((n: Note) => {
              notes[n.id] = n;
              noteIds.push(n.id);
            });

            openBooks[ob.id] = {
              ...emptyBook(ob.id, ob.name, ob.created_at, ob.updated_at),
              rootIds,
              documentIds,
              noteIds,
            };
          });

          // Study history is loaded per book by loadStudy, which can land
          // before or after this — so keep what it already fetched rather
          // than blanking it, and only drop books that no longer exist.
          set((state) => {
            const gone = Object.values(state.openBooks).filter(
              (b) => !openBooks[b.id],
            );
            for (const book of Object.values(openBooks)) {
              const prev = state.openBooks[book.id];
              if (!prev) continue;
              book.messageIds = prev.messageIds;
              book.flashcardIds = prev.flashcardIds;
              book.examSessionIds = prev.examSessionIds;
              book.mcqSessionIds = prev.mcqSessionIds;
              book.videoIds = prev.videoIds;
              book.summaryIds = prev.summaryIds;
            }
            const goneIds = (key: keyof OpenBook) =>
              gone.flatMap((b) => (b[key] as string[] | undefined) ?? []);
            return {
              openBooks,
              roots,
              documents,
              notes,
              messages: omitIds(state.messages, goneIds("messageIds")),
              flashcards: omitIds(state.flashcards, goneIds("flashcardIds")),
              examSessions: omitIds(
                state.examSessions,
                goneIds("examSessionIds"),
              ),
              mcqSessions: omitIds(state.mcqSessions, goneIds("mcqSessionIds")),
              videos: omitIds(state.videos, goneIds("videoIds")),
              summaries: omitIds(state.summaries, goneIds("summaryIds")),
            };
          });
        } catch (err) {
          toastError("Failed to load OpenBooks", err);
        }
      },

      // ───────── library ─────────
      // Material is a set of folders, not a list of uploads. Every mutation
      // triggers a reindex on the backend, so all of these re-sync the whole
      // library rather than patching entities individually.

      loadLibrary: async (openBookId) => {
        try {
          const data = await api.getLibrary(openBookId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;

            const roots: Record<string, LibraryRoot> = omitIds(
              state.roots,
              book.rootIds,
            );
            const documents: Record<string, OpenBookDocument> = omitIds(
              state.documents,
              book.documentIds,
            );

            const rootIds: string[] = [];
            for (const r of data.roots as RootPayload[]) {
              roots[r.id] = toRoot(r, openBookId);
              rootIds.push(r.id);
            }
            const documentIds: string[] = [];
            for (const d of data.files as DocumentPayload[]) {
              documents[d.id] = toDocument(d, openBookId);
              documentIds.push(d.id);
            }

            return {
              roots,
              documents,
              openBooks: {
                ...state.openBooks,
                [openBookId]: { ...book, rootIds, documentIds },
              },
            };
          });
        } catch (err) {
          toastError("Failed to load library", err);
        }
      },

      linkFolder: async (openBookId, path) => {
        try {
          const { index } = await api.linkFolder(openBookId, path);
          await get().loadLibrary(openBookId);
          reportIndex(index);
        } catch (err) {
          toastError("Failed to link folder", err);
          throw err;
        }
      },

      unlinkFolder: async (openBookId, rootId) => {
        try {
          await api.unlinkFolder(openBookId, rootId);
          await get().loadLibrary(openBookId);
          toast.success("Folder unlinked. Files on disk were not touched.");
        } catch (err) {
          toastError("Failed to unlink folder", err);
          throw err;
        }
      },

      uploadFiles: async (openBookId, files) => {
        try {
          const index = await api.uploadFiles(openBookId, files);
          await get().loadLibrary(openBookId);
          reportIndex(index);
        } catch (err) {
          toastError("Failed to add files", err);
          throw err;
        }
      },

      reindexLibrary: async (openBookId) => {
        try {
          const index = await api.reindexLibrary(openBookId);
          await get().loadLibrary(openBookId);
          reportIndex(index, { announceNoChanges: true });
        } catch (err) {
          toastError("Failed to rescan library", err);
        }
      },

      // Optimistic: flip the ticks immediately, roll back if the backend refuses.
      setDocumentsIncluded: async (openBookId, docIds, included) => {
        const book = get().openBooks[openBookId];
        if (!book) return;
        const ids = docIds === "all" ? book.documentIds : docIds;
        const before = get().documents;

        set((state) => {
          const documents = { ...state.documents };
          for (const id of ids) {
            if (documents[id]) documents[id] = { ...documents[id], included };
          }
          return { documents };
        });

        try {
          await api.setSelection(
            openBookId,
            docIds === "all"
              ? { all: true, included }
              : { documentIds: docIds, included },
          );
        } catch (err) {
          set({ documents: before });
          toastError("Failed to update selection", err);
        }
      },

      removeDocument: async (openBookId, docId) => {
        try {
          await api.removeFile(docId);
          await get().loadLibrary(openBookId);
        } catch (err) {
          toastError("Failed to remove file", err);
          throw err;
        }
      },

      // ───────── study history ─────────

      loadStudy: async (openBookId) => {
        try {
          const data: StudyPayload = await api.getStudy(openBookId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;

            // replace this book's slice of each table wholesale
            const messages = omitIds(state.messages, book.messageIds);
            const flashcards = omitIds(state.flashcards, book.flashcardIds);
            const examSessions = omitIds(
              state.examSessions,
              book.examSessionIds,
            );
            const mcqSessions = omitIds(state.mcqSessions, book.mcqSessionIds);
            const videos = omitIds(state.videos, book.videoIds);
            const summaries = omitIds(state.summaries, book.summaryIds);

            data.messages.forEach(
              (m) => (messages[m.id] = toMessage(m, openBookId)),
            );
            data.flashcards.forEach(
              (f) => (flashcards[f.id] = toFlashcard(f, openBookId)),
            );
            data.exam_sessions.forEach(
              (e) => (examSessions[e.id] = toExamSession(e, openBookId)),
            );
            data.mcq_sessions.forEach(
              (m) => (mcqSessions[m.id] = toMCQSession(m, openBookId)),
            );
            data.videos.forEach(
              (v) => (videos[v.id] = toVideo(v, openBookId)),
            );
            data.summaries.forEach(
              (x) => (summaries[x.id] = toSummary(x, openBookId)),
            );

            return {
              messages,
              flashcards,
              examSessions,
              mcqSessions,
              videos,
              summaries,
              openBooks: {
                ...state.openBooks,
                [openBookId]: {
                  ...book,
                  messageIds: data.messages.map((m) => m.id),
                  flashcardIds: data.flashcards.map((f) => f.id),
                  examSessionIds: data.exam_sessions.map((e) => e.id),
                  mcqSessionIds: data.mcq_sessions.map((m) => m.id),
                  videoIds: data.videos.map((v) => v.id),
                  summaryIds: data.summaries.map((x) => x.id),
                },
              },
            };
          });
        } catch (err) {
          toastError("Failed to load study history", err);
        }
      },

      addMessage: (openBookId, message) =>
        set((state) => {
          const book = state.openBooks[openBookId];
          if (!book) return state;
          return {
            messages: {
              ...state.messages,
              [message.id]: { ...message, openBookId }, // FK stamped here, not by callers
            },
            openBooks: {
              ...state.openBooks,
              [openBookId]: {
                ...book,
                messageIds: [...book.messageIds, message.id],
                updatedAt: new Date().toISOString(),
              },
            },
          };
        }),

      clearConversation: async (openBookId) => {
        try {
          await api.clearConversation(openBookId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            return {
              messages: omitIds(state.messages, book.messageIds),
              openBooks: {
                ...state.openBooks,
                [openBookId]: {
                  ...book,
                  messageIds: [],
                  updatedAt: new Date().toISOString(),
                },
              },
            };
          });
        } catch (err) {
          toastError("Failed to clear conversation", err);
        }
      },

      // ───────── flashcards ─────────

      generateFlashcards: async (openBookId) => {
        try {
          const data: { flashcards: FlashcardPayload[] } =
            await api.generateFlashcards(openBookId);
          const cards = data.flashcards.map((f) => toFlashcard(f, openBookId));
          set((state) => {
            const b = state.openBooks[openBookId];
            if (!b) return state;
            const table = { ...state.flashcards };
            cards.forEach((c) => (table[c.id] = c));
            return {
              flashcards: table,
              openBooks: {
                ...state.openBooks,
                [openBookId]: {
                  ...b,
                  flashcardIds: [...b.flashcardIds, ...cards.map((c) => c.id)],
                  updatedAt: new Date().toISOString(),
                },
              },
            };
          });
        } catch (err) {
          toastError("Failed to generate flashcards", err);
          throw err;
        }
      },

      removeFlashcard: async (openBookId, flashcardId) => {
        try {
          await api.deleteFlashcard(flashcardId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            return {
              flashcards: omitIds(state.flashcards, [flashcardId]),
              openBooks: {
                ...state.openBooks,
                [openBookId]: {
                  ...book,
                  flashcardIds: book.flashcardIds.filter(
                    (id) => id !== flashcardId,
                  ),
                },
              },
            };
          });
        } catch (err) {
          toastError("Failed to delete flashcard", err);
        }
      },

      removeAllFlashcards: async (openBookId) => {
        try {
          await api.deleteAllFlashcards(openBookId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            return {
              flashcards: omitIds(state.flashcards, book.flashcardIds),
              openBooks: {
                ...state.openBooks,
                [openBookId]: { ...book, flashcardIds: [] },
              },
            };
          });
        } catch (err) {
          toastError("Failed to delete flashcards", err);
        }
      },

      // ───────── exams / mcqs ─────────
      // The backend stores each session as it generates it; attempts are
      // written back with saveExamAttempt / saveMCQSelections.

      generateExam: async (openBookId) => {
        try {
          const data: { session: ExamSessionPayload } =
            await api.generateExam(openBookId);
          const session = toExamSession(data.session, openBookId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            const { table, book: next } = upsertChild(
              book,
              "examSessionIds",
              state.examSessions,
              session,
            );
            return {
              examSessions: table,
              openBooks: { ...state.openBooks, [openBookId]: next },
            };
          });
          return session.id;
        } catch (err) {
          toastError("Failed to generate exam", err);
          throw err;
        }
      },

      generateMCQ: async (openBookId) => {
        try {
          const data: { session: MCQSessionPayload } =
            await api.generateMCQ(openBookId);
          const session = toMCQSession(data.session, openBookId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            const { table, book: next } = upsertChild(
              book,
              "mcqSessionIds",
              state.mcqSessions,
              session,
            );
            return {
              mcqSessions: table,
              openBooks: { ...state.openBooks, [openBookId]: next },
            };
          });
          return session.id;
        } catch (err) {
          toastError("Failed to generate MCQ", err);
          throw err;
        }
      },

      // Both apply the change locally rather than adopting the response:
      // saves fire in quick succession and their responses can land out of
      // order, so the last one to arrive is not necessarily the newest.
      saveExamAttempt: async (sessionId, attempt) => {
        const { answers = {}, result } = attempt;
        set((state) => {
          const prev = state.examSessions[sessionId];
          if (!prev) return state;
          return {
            examSessions: {
              ...state.examSessions,
              [sessionId]: {
                ...prev,
                questions: prev.questions.map((q) =>
                  q.id in answers ? { ...q, userAnswer: answers[q.id] } : q,
                ),
                ...(result !== undefined ? { result } : {}),
              },
            },
          };
        });
        try {
          await api.updateExam(sessionId, attempt);
        } catch (err) {
          toastError("Failed to save exam", err);
        }
      },

      saveMCQSelections: async (sessionId, selections) => {
        set((state) => {
          const prev = state.mcqSessions[sessionId];
          if (!prev) return state;
          return {
            mcqSessions: {
              ...state.mcqSessions,
              [sessionId]: {
                ...prev,
                questions: prev.questions.map((q) =>
                  q.id in selections
                    ? { ...q, selectedIndex: selections[q.id] }
                    : q,
                ),
              },
            },
          };
        });
        try {
          await api.updateMCQ(sessionId, selections);
        } catch (err) {
          toastError("Failed to save answers", err);
        }
      },

      removeExamSession: async (openBookId, sessionId) => {
        try {
          await api.deleteExam(sessionId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            return {
              examSessions: omitIds(state.examSessions, [sessionId]),
              openBooks: {
                ...state.openBooks,
                [openBookId]: {
                  ...book,
                  examSessionIds: book.examSessionIds.filter(
                    (id) => id !== sessionId,
                  ),
                },
              },
            };
          });
        } catch (err) {
          toastError("Failed to delete exam", err);
        }
      },

      removeMCQSession: async (openBookId, sessionId) => {
        try {
          await api.deleteMCQ(sessionId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            return {
              mcqSessions: omitIds(state.mcqSessions, [sessionId]),
              openBooks: {
                ...state.openBooks,
                [openBookId]: {
                  ...book,
                  mcqSessionIds: book.mcqSessionIds.filter(
                    (id) => id !== sessionId,
                  ),
                },
              },
            };
          });
        } catch (err) {
          toastError("Failed to delete MCQ", err);
        }
      },

      // ───────── videos ─────────

      generateVideo: async (openBookId, topic) => {
        try {
          const data: { video: VideoPayload } =
            await api.generateVideo(openBookId, topic);
          const video = toVideo(data.video, openBookId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            const { table, book: next } = upsertChild(
              book,
              "videoIds",
              state.videos,
              video,
            );
            return {
              videos: table,
              openBooks: { ...state.openBooks, [openBookId]: next },
            };
          });
          return video.id;
        } catch (err) {
          toastError("Couldn't make the video", err);
          throw err;
        }
      },

      removeVideo: async (openBookId, videoId) => {
        try {
          await api.deleteVideo(videoId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            return {
              videos: omitIds(state.videos, [videoId]),
              openBooks: {
                ...state.openBooks,
                [openBookId]: {
                  ...book,
                  videoIds: book.videoIds.filter(
                    (id) => id !== videoId,
                  ),
                },
              },
            };
          });
        } catch (err) {
          toastError("Failed to delete video", err);
        }
      },

      // ───────── summaries ─────────

      generateSummary: async (openBookId) => {
        try {
          const data: { summary: SummaryPayload } =
            await api.summarise(openBookId);
          const summary = toSummary(data.summary, openBookId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            const { table, book: next } = upsertChild(
              book,
              "summaryIds",
              state.summaries,
              summary,
            );
            return {
              summaries: table,
              openBooks: { ...state.openBooks, [openBookId]: next },
            };
          });
        } catch (err) {
          toastError("Failed to generate summary", err);
          throw err;
        }
      },

      removeSummary: async (openBookId, summaryId) => {
        try {
          await api.deleteSummary(summaryId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            return {
              summaries: omitIds(state.summaries, [summaryId]),
              openBooks: {
                ...state.openBooks,
                [openBookId]: {
                  ...book,
                  summaryIds: book.summaryIds.filter((id) => id !== summaryId),
                },
              },
            };
          });
        } catch (err) {
          toastError("Failed to delete summary", err);
        }
      },

      // ───────── notes ─────────

      createNote: async (openBookId, title) => {
        try {
          const note = await api.createNote(openBookId, title);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            return {
              notes: { ...state.notes, [note.id]: note },
              openBooks: {
                ...state.openBooks,
                [openBookId]: { ...book, noteIds: [note.id, ...book.noteIds] }, // newest first
              },
            };
          });
          return note;
        } catch (err) {
          toastError("Failed to create note", err);
          throw err;
        }
      },

      updateNote: async (noteId, data) => {
        try {
          const updated = await api.updateNote(noteId, data);
          // the payoff: only notes[noteId] changes. the book object is untouched,
          // so nothing watching the book re-renders on every autosave
          set((state) => ({
            notes: { ...state.notes, [noteId]: updated },
          }));
        } catch (err) {
          toastError("Failed to update note", err);
          throw err;
        }
      },

      deleteNote: async (openBookId, noteId) => {
        try {
          await api.deleteNote(noteId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            return {
              notes: omitIds(state.notes, [noteId]),
              openBooks: {
                ...state.openBooks,
                [openBookId]: {
                  ...book,
                  noteIds: book.noteIds.filter((id) => id !== noteId),
                },
              },
            };
          });
        } catch (err) {
          toastError("Failed to delete note", err);
          throw err;
        }
      },

      loadNotes: async (openBookId) => {
        try {
          const fetched: Note[] = await api.getNotes(openBookId);
          set((state) => {
            const book = state.openBooks[openBookId];
            if (!book) return state;
            const nextNotes = omitIds(state.notes, book.noteIds); // drop this book's old notes
            const noteIds: string[] = [];
            fetched.forEach((n) => {
              nextNotes[n.id] = n;
              noteIds.push(n.id);
            });
            return {
              notes: nextNotes,
              openBooks: {
                ...state.openBooks,
                [openBookId]: { ...book, noteIds },
              },
            };
          });
        } catch (err) {
          toastError("Failed to load notes", err);
        }
      },
    }),
    {
      name: "openbook-store",
      // v2: documents became library files and per-file selection was removed,
      // so a v1 book has no rootIds and would crash the selectors. Discarding
      // is safe — loadOpenBooks refetches everything from the backend.
      // v3: books gained a list of videos.
      version: 3,
      migrate: () => undefined as never,
      partialize: (state) => ({
        openBooks: state.openBooks,
        roots: state.roots,
        documents: state.documents,
      }),
    },
  ),
);

// ───────────────────────── selectors ─────────────────────────
// these build new arrays each call, so useShallow compares contents
// (entity references) instead of the array reference — entities only
// change when actually edited, so re-renders stay surgical

const isDefined = <T>(x: T | undefined): x is T => x !== undefined;

export const useBookDocuments = (bookId: string | null | undefined) =>
  useOpenBookStore(
    useShallow((s) => {
      const book = bookId ? s.openBooks[bookId] : undefined;
      return book
        ? book.documentIds.map((id) => s.documents[id]).filter(isDefined)
        : [];
    }),
  );

export const useBookRoots = (bookId: string | null | undefined) =>
  useOpenBookStore(
    useShallow((s) => {
      const book = bookId ? s.openBooks[bookId] : undefined;
      return book
        ? book.rootIds.map((id) => s.roots[id]).filter(isDefined)
        : [];
    }),
  );

export const useBookMessages = (bookId: string | null | undefined) =>
  useOpenBookStore(
    useShallow((s) => {
      const book = bookId ? s.openBooks[bookId] : undefined;
      return book
        ? book.messageIds.map((id) => s.messages[id]).filter(isDefined)
        : [];
    }),
  );

export const useBookNotes = (bookId: string | null | undefined) =>
  useOpenBookStore(
    useShallow((s) => {
      const book = bookId ? s.openBooks[bookId] : undefined;
      return book
        ? book.noteIds.map((id) => s.notes[id]).filter(isDefined)
        : [];
    }),
  );

export const useBookFlashcards = (bookId: string | null | undefined) =>
  useOpenBookStore(
    useShallow((s) => {
      const book = bookId ? s.openBooks[bookId] : undefined;
      return book
        ? book.flashcardIds.map((id) => s.flashcards[id]).filter(isDefined)
        : [];
    }),
  );

export const useBookExamSessions = (bookId: string | null | undefined) =>
  useOpenBookStore(
    useShallow((s) => {
      const book = bookId ? s.openBooks[bookId] : undefined;
      return book
        ? book.examSessionIds.map((id) => s.examSessions[id]).filter(isDefined)
        : [];
    }),
  );

export const useBookMCQSessions = (bookId: string | null | undefined) =>
  useOpenBookStore(
    useShallow((s) => {
      const book = bookId ? s.openBooks[bookId] : undefined;
      return book
        ? book.mcqSessionIds.map((id) => s.mcqSessions[id]).filter(isDefined)
        : [];
    }),
  );

export const useBookVideos = (bookId: string | null | undefined) =>
  useOpenBookStore(
    useShallow((s) => {
      const book = bookId ? s.openBooks[bookId] : undefined;
      return book
        ? book.videoIds.map((id) => s.videos[id]).filter(isDefined)
        : [];
    }),
  );

export const useBookSummaries = (bookId: string | null | undefined) =>
  useOpenBookStore(
    useShallow((s) => {
      const book = bookId ? s.openBooks[bookId] : undefined;
      return book
        ? book.summaryIds.map((id) => s.summaries[id]).filter(isDefined)
        : [];
    }),
  );
