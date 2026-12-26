import { useEffect, useState } from "react";
import {
  useOpenBookStore,
  useBookFlashcards,
  useBookExamSessions,
  useBookMCQSessions,
  useBookNotes,
  useBookVideos,
} from "@/store/openBookStore";
import type { MCQSession } from "@/store/openBookStore";
import { useActiveOpenBook } from "@/hooks/useActiveOpenBook";
import { useBookDocuments } from "@/store/openBookStore";
import { useUIStore } from "@/store/uiStore";
import { Separator } from "@/components/ui/separator";
import {
  Brain,
  GraduationCap,
  CircleDot,
  Clapperboard,
  Clock,
  Trash2,
  Sparkles,
  StickyNote,
} from "lucide-react";
import { FlashcardsDialog } from "@/components/flashcards/FlashcardsDialog";
import { ExamDialog } from "@/components/flashcards/ExamDialog";
import { MCQDialog } from "@/components/flashcards/MCQDialog";
import { VideoDialog } from "@/components/video/VideoDialog";
import { NoteEditor } from "@/components/notes/NoteEditor";

type GenerateType = "flashcards" | "exam" | "mcq";

/** Show progress once the student has started answering. */
const mcqLabel = (questions: MCQSession["questions"]) => {
  const answered = questions.filter((q) => q.selectedIndex !== null);
  if (!answered.length) return `MCQ (${questions.length} questions)`;
  if (answered.length < questions.length)
    return `MCQ — ${answered.length}/${questions.length} answered`;
  const correct = answered.filter((q) => q.selectedIndex === q.correctIndex);
  return `MCQ — ${correct.length}/${questions.length} correct`;
};

/** History now spans days, so a bare time is ambiguous past today. */
const formatWhen = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
};

export function RightSidebar() {
  const generateFlashcards = useOpenBookStore((s) => s.generateFlashcards);
  const generateExam = useOpenBookStore((s) => s.generateExam);
  const generateMCQ = useOpenBookStore((s) => s.generateMCQ);
  const removeExamSession = useOpenBookStore((s) => s.removeExamSession);
  const removeMCQSession = useOpenBookStore((s) => s.removeMCQSession);
  const removeAllFlashcards = useOpenBookStore((s) => s.removeAllFlashcards);
  const removeVideo = useOpenBookStore((s) => s.removeVideo);
  const deleteNote = useOpenBookStore((s) => s.deleteNote);
  const loadNotes = useOpenBookStore((s) => s.loadNotes);
  const setActiveDialog = useUIStore((s) => s.setActiveDialog);
  const makingVideoFor = useUIStore((s) => s.makingVideoFor);

  const activeOpenBook = useActiveOpenBook(); // from URL param
  const documents = useBookDocuments(activeOpenBook?.id);
  const flashcards = useBookFlashcards(activeOpenBook?.id);
  const examSessions = useBookExamSessions(activeOpenBook?.id);
  const mcqSessions = useBookMCQSessions(activeOpenBook?.id);
  const videos = useBookVideos(activeOpenBook?.id);
  const notes = useBookNotes(activeOpenBook?.id);

  const [isGenerating, setIsGenerating] = useState<GenerateType | null>(null);

  useEffect(() => {
    if (activeOpenBook?.id) loadNotes(activeOpenBook.id);
  }, [activeOpenBook?.id, loadNotes]);

  if (!activeOpenBook) {
    return (
      <div className="h-full w-full border-l border-border flex items-center justify-center p-4">
        <p className="text-xs text-muted-foreground text-center">
          Select an OpenBook to use AI features
        </p>
      </div>
    );
  }

  const noDocsSelected = !documents.some((d) => d.included);

  const handleGenerate = async (type: GenerateType) => {
    if (noDocsSelected || isGenerating) return;
    setIsGenerating(type);
    try {
      if (type === "flashcards") {
        await generateFlashcards(activeOpenBook.id);
        setActiveDialog({ type: "flashcards" });
      } else if (type === "exam") {
        const sessionId = await generateExam(activeOpenBook.id);
        setActiveDialog({ type: "exam", sessionId });
      } else if (type === "mcq") {
        const sessionId = await generateMCQ(activeOpenBook.id);
        setActiveDialog({ type: "mcq", sessionId });
      }
    } catch {
      // store handles toast
    } finally {
      setIsGenerating(null);
    }
  };

  const actions = [
    { type: "flashcards" as const, label: "Generate Flashcards", icon: Brain },
    { type: "exam" as const, label: "Generate Exam", icon: GraduationCap },
    { type: "mcq" as const, label: "Generate MCQ", icon: CircleDot },
  ];

  const typeIcon = {
    flashcards: Brain,
    exam: GraduationCap,
    mcq: CircleDot,
    video: Clapperboard,
    note: StickyNote,
  };

  const allHistory = [
    ...(flashcards.length > 0
      ? [
          {
            type: "flashcards" as const,
            id: "flashcards",
            label: `Flashcards (${flashcards.length} cards)`,
            // the deck moves up the list whenever cards are added to it
            createdAt: flashcards[flashcards.length - 1]?.createdAt,
          },
        ]
      : []),
    ...examSessions.map((s) => ({
      type: "exam" as const,
      id: s.id,
      label: s.result
        ? `Exam — ${s.result.percentage}%`
        : `Exam (${s.questions.length} questions)`,
      createdAt: s.createdAt,
    })),
    ...mcqSessions.map((s) => ({
      type: "mcq" as const,
      id: s.id,
      label: mcqLabel(s.questions),
      createdAt: s.createdAt,
    })),
    ...videos.map((v) => ({
      type: "video" as const,
      id: v.id,
      label: v.title,
      createdAt: v.createdAt,
    })),
    ...notes.map((n) => ({
      type: "note" as const,
      id: n.id,
      label: n.title || "Untitled note",
      createdAt: n.updated_at,
    })),
  ].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  return (
    <div className="h-full w-full border-l border-border flex flex-col overflow-hidden relative">
      <div className="flex-1 p-3 space-y-2 overflow-y-auto">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
          Generate
        </p>
        {actions.map(({ type, label, icon: Icon }) => (
          <button
            key={type}
            onClick={() => handleGenerate(type)}
            disabled={!!isGenerating || noDocsSelected}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border border-border hover:bg-muted/50 transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
              {isGenerating === type ? (
                <Sparkles className="w-3.5 h-3.5 text-primary animate-pulse" />
              ) : (
                <Icon className="w-3.5 h-3.5 text-primary" />
              )}
            </div>
            <span className="text-sm text-foreground">
              {isGenerating === type ? "Generating..." : label}
            </span>
          </button>
        ))}

        <button
          onClick={() => setActiveDialog({ type: "video", videoId: null })}
          disabled={noDocsSelected}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border border-border hover:bg-muted/50 transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
            {makingVideoFor ? (
              <Sparkles className="w-3.5 h-3.5 text-primary animate-pulse" />
            ) : (
              <Clapperboard className="w-3.5 h-3.5 text-primary" />
            )}
          </div>
          <span className="text-sm text-foreground">
            {makingVideoFor ? "Making your video..." : "Explain as Video"}
          </span>
        </button>

        <button
          onClick={() => setActiveDialog({ type: "note", noteId: null })}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border border-border hover:bg-muted/50 transition-colors text-left"
        >
          <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
            <StickyNote className="w-3.5 h-3.5 text-primary" />
          </div>
          <span className="text-sm text-foreground">New Note</span>
        </button>

        {noDocsSelected && (
          <p className="text-xs text-muted-foreground text-center pt-2">
            Tick some files in your library first
          </p>
        )}
      </div>

      <Separator />

      <div className="flex-1 p-3 overflow-y-auto">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
          History
        </p>

        {allHistory.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <Clock className="w-6 h-6 mx-auto mb-2 opacity-20" />
            <p className="text-xs">Nothing generated yet</p>
          </div>
        ) : (
          <div className="space-y-1">
            {allHistory.map((item) => {
              const Icon = typeIcon[item.type];
              return (
                <div
                  key={`${item.type}-${item.id}`}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-muted/50 transition-colors group"
                >
                  <button
                    className="flex items-center gap-3 flex-1 text-left min-w-0"
                    onClick={() => {
                      if (item.type === "flashcards")
                        setActiveDialog({ type: "flashcards" });
                      else if (item.type === "exam")
                        setActiveDialog({ type: "exam", sessionId: item.id });
                      else if (item.type === "mcq")
                        setActiveDialog({ type: "mcq", sessionId: item.id });
                      else if (item.type === "video")
                        setActiveDialog({ type: "video", videoId: item.id });
                      else if (item.type === "note")
                        setActiveDialog({ type: "note", noteId: item.id });
                    }}
                  >
                    <Icon className="w-3.5 h-3.5 text-primary shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-foreground truncate">
                        {item.label}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatWhen(item.createdAt)}
                      </p>
                    </div>
                  </button>
                  <button
                    onClick={() => {
                      if (item.type === "exam")
                        removeExamSession(activeOpenBook.id, item.id);
                      else if (item.type === "mcq")
                        removeMCQSession(activeOpenBook.id, item.id);
                      else if (item.type === "flashcards")
                        removeAllFlashcards(activeOpenBook.id);
                      else if (item.type === "video")
                        removeVideo(activeOpenBook.id, item.id);
                      else if (item.type === "note")
                        deleteNote(activeOpenBook.id, item.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <FlashcardsDialog openBookId={activeOpenBook.id} />
      <ExamDialog openBookId={activeOpenBook.id} />
      <MCQDialog openBookId={activeOpenBook.id} />
      <VideoDialog openBookId={activeOpenBook.id} />
      <NoteEditor openBookId={activeOpenBook.id} />
    </div>
  );
}
