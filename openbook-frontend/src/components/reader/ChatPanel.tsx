import { useState, useEffect, useMemo, useRef } from "react";
import { useUIStore } from "@/store/uiStore";
import {
  useOpenBookStore,
  useBookDocuments,
  useBookMessages,
} from "@/store/openBookStore";
import { Button } from "@/components/ui/button";
import {
  ArrowDown,
  SendHorizonal,
  Bot,
  Trash2,
  Volume2,
  VolumeX,
  ImagePlus,
  FileSearch,
  Search,
  Globe,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api } from "@/api/client";
import { useChatScroll } from "@/hooks/useChatScroll";
import { useTTS } from "@/hooks/useTTS";
import { useSettingsStore } from "@/store/settingsStore";
import { ChatRail } from "@/components/chat/ChatRail";
import { ModelPicker } from "@/components/chat/ModelPicker";
import {
  EffortPicker,
  ModelNotice,
  SourceToggle,
} from "@/components/chat/ComposerControls";
import { Markdown } from "@/components/chat/Markdown";
import { DiagramRetry } from "@/lib/diagramRetry";
import type { ToolActivity } from "@/store/openBookStore";
import { toast } from "sonner";
import { useActiveOpenBook } from "@/hooks/useActiveOpenBook";

const TOOL_VERB: Record<string, string> = {
  Read: "Read",
  Grep: "Searched",
  Glob: "Listed",
  Run: "Ran",
  ViewPage: "Looked at",
  WebSearch: "Searched the web for",
  WebFetch: "Opened",
};

const toolIcon = (name: string) =>
  name === "Read" || name === "ViewPage"
    ? FileSearch
    : name === "WebSearch" || name === "WebFetch"
      ? Globe
      : Search;

/** What the agent read or searched, shown inline so the work is visible. */
function ToolTrace({
  tools,
  live,
}: {
  tools: ToolActivity[];
  live?: boolean;
}) {
  if (!tools.length) return null;
  return (
    <div className="flex flex-col gap-0.5 mb-1.5">
      {tools.map((t, i) => {
        const Icon = toolIcon(t.name);
        return (
        <div
          key={`${t.name}-${i}`}
          className="flex items-center gap-1.5 text-[11px] text-muted-foreground"
        >
          <Icon className="w-3 h-3 shrink-0" />
          <span className="truncate">
            {TOOL_VERB[t.name] ?? "Used"} {t.summary}
          </span>
          {live && i === tools.length - 1 && (
            <span className="w-1 h-1 rounded-full bg-primary animate-pulse" />
          )}
        </div>
        );
      })}
    </div>
  );
}

interface ChatPanelProps {
  openBookId: string;
}

export function ChatPanel({ openBookId }: ChatPanelProps) {
  const addMessage = useOpenBookStore((s) => s.addMessage);
  const clearConversation = useOpenBookStore((s) => s.clearConversation);

  // book meta: still needed to guard against a missing OpenBook
  const book = useActiveOpenBook();
  // resolved message entities, in order
  const messages = useBookMessages(openBookId);
  const documents = useBookDocuments(openBookId);

  const { pendingChatMessage, setPendingChatMessage } = useUIStore();
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [streamingContent, setStreamingContent] = useState("");
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const {
    scrollerRef,
    contentRef,
    onScroll,
    atEnd,
    visible,
    scrollToEnd,
    scrollToQuestion,
  } = useChatScroll(openBookId);
  const questions = useMemo(
    () =>
      messages
        .filter((m) => m.role === "user")
        .map((m) => ({ id: m.id, text: m.content })),
    [messages],
  );
  const showRail = questions.length > 1;
  const { speak, stop, isSpeaking } = useTTS();

  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [activeTools, setActiveTools] = useState<ToolActivity[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const provider = useSettingsStore((s) => s.provider);
  const libraryOpen = useSettingsStore((s) => s.libraryOpen);
  const toggleLibrary = useSettingsStore((s) => s.toggleLibrary);
  const selectedModelCapabilities = useSettingsStore(
    (s) => s.selectedModelCapabilities,
  );
  // image input is an Ollama-vision feature; the agent providers take text
  const canUseVision =
    provider === "ollama" && selectedModelCapabilities.includes("vision");

  const handleSpeak = (id: string, content: string) => {
    if (speakingId === id && isSpeaking) {
      stop();
      setSpeakingId(null);
    } else {
      setSpeakingId(id);
      speak(content, () => setSpeakingId(null));
    }
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const base64 = result.split(",")[1];
      setPendingImage(base64);
    };
    reader.readAsDataURL(file);
  };

  const handleSendMessage = async (messageText: string) => {
    if ((!messageText.trim() && !pendingImage) || isLoading || !book) return;

    const userMessage = {
      id: crypto.randomUUID(),
      role: "user" as const,
      content: messageText.trim() || "(image)",
      createdAt: new Date().toISOString(),
      image: pendingImage ?? undefined,
    };

    addMessage(openBookId, userMessage);
    scrollToEnd();
    const imageToSend = pendingImage;
    setPendingImage(null);
    setInput("");
    setIsLoading(true);
    setStreamingContent("");
    setActiveTools([]);

    // collected outside state so the done handler sees the final list
    const tools: ToolActivity[] = [];

    const finish = () => {
      setStreamingContent("");
      setActiveTools([]);
      setIsLoading(false);
    };

    try {
      await api.chat(
        openBookId,
        userMessage.content,
        {
          onText: (delta) => setStreamingContent((prev) => prev + delta),
          onTool: (tool) => {
            tools.push(tool);
            setActiveTools([...tools]);
          },
          onDone: (full, messageId) => {
            addMessage(openBookId, {
              id: messageId ?? crypto.randomUUID(),
              role: "assistant",
              content: full,
              createdAt: new Date().toISOString(),
              ...(tools.length ? { tools: [...tools] } : {}),
            });
            finish();
          },
          onError: (message) => {
            toast.error(message);
            finish();
          },
        },
        imageToSend ? [imageToSend] : undefined,
        userMessage.id,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      finish();
    }
  };

  useEffect(() => {
    // one sent during an answer waits for it to finish
    if (pendingChatMessage && !isLoading) {
      const msg = pendingChatMessage;
      setPendingChatMessage(null);
      setTimeout(() => handleSendMessage(msg), 0);
    }
  }, [pendingChatMessage, isLoading]);

  const handleSend = async () => {
    await handleSendMessage(input);
  };

  const redrawDiagram = () =>
    handleSendMessage(
      "The diagram in your last answer could not be drawn. Please draw it again, more simply.",
    );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  if (!book) return null;

  const isEmptyLibrary = documents.length === 0;
  const nothingTicked = !isEmptyLibrary && !documents.some((d) => d.included);
  const cannotAsk = isEmptyLibrary || nothingTicked;

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-4 py-2 border-b border-border shrink-0">
        <p className="text-xs text-muted-foreground">
          {documents.filter((d) => d.included).length} of {documents.length} file
          {documents.length === 1 ? "" : "s"} in use
        </p>
        {messages.length > 0 && (
          <Button
            variant="ghost"
            size="icon"
            className="w-7 h-7 text-muted-foreground hover:text-destructive"
            onClick={() => clearConversation(openBookId)}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>

      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollerRef}
          onScroll={onScroll}
          className="h-full overflow-y-auto"
        >
          <div
            ref={contentRef}
            className={cn(
              "min-h-full w-full max-w-4xl mx-auto flex flex-col gap-4 p-4",
              showRail && "pl-9",
            )}
          >
            {messages.length === 0 && !streamingContent ? (
              <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground gap-2">
                <p className="text-sm">Ask anything about your material</p>
                <p className="text-xs opacity-60">
                  Select text anywhere to explain, simplify or define
                </p>
                {cannotAsk && !libraryOpen && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={toggleLibrary}
                  >
                    Show library
                  </Button>
                )}
              </div>
            ) : (
              <>
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    data-question={msg.role === "user" ? "" : undefined}
                    className={cn(
                      "flex gap-3",
                      msg.role === "user" ? "justify-end" : "justify-start",
                    )}
                  >
                    {msg.role === "assistant" ? (
                      <div className="flex flex-col gap-1 max-w-[80%]">
                        {msg.tools?.length ? <ToolTrace tools={msg.tools} /> : null}
                        <div className="rounded-xl px-3 py-2 text-sm bg-muted text-foreground">
                          <div className="prose prose-sm dark:prose-invert max-w-none">
                            <DiagramRetry.Provider
                              value={
                                msg === messages.at(-1) && !isLoading && !cannotAsk
                                  ? redrawDiagram
                                  : null
                              }
                            >
                              <Markdown>{msg.content}</Markdown>
                            </DiagramRetry.Provider>
                          </div>
                        </div>
                        <button
                          onClick={() => handleSpeak(msg.id, msg.content)}
                          className="self-start flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors px-1"
                        >
                          {speakingId === msg.id && isSpeaking ? (
                            <>
                              <VolumeX className="w-3 h-3" />
                              Stop
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3 h-3" />
                              Listen
                            </>
                          )}
                        </button>
                      </div>
                    ) : (
                      <div className="max-w-[80%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm bg-primary text-primary-foreground">
                        {msg.image && (
                          <img
                            src={`data:image/png;base64,${msg.image}`}
                            alt="user upload"
                            className="rounded-md mb-2 max-w-full max-h-64 object-contain"
                          />
                        )}
                        {msg.content}
                      </div>
                    )}
                  </div>
                ))}

                {streamingContent && (
                  <div className="flex gap-3 justify-start">
                    <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
                      <Bot className="w-3.5 h-3.5 text-primary" />
                    </div>
                    <div className="max-w-[80%] flex flex-col">
                      <ToolTrace tools={activeTools} live />
                      <div className="rounded-xl px-3 py-2 text-sm bg-muted text-foreground">
                        <div className="prose prose-sm dark:prose-invert max-w-none">
                          <Markdown streaming>{streamingContent}</Markdown>
                        </div>
                        <span className="inline-block w-1 h-3 bg-primary ml-0.5 animate-pulse" />
                      </div>
                    </div>
                  </div>
                )}

                {isLoading && !streamingContent && (
                  <div className="flex gap-3 justify-start">
                    <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                      <Bot className="w-3.5 h-3.5 text-primary" />
                    </div>
                    {activeTools.length > 0 ? (
                      <ToolTrace tools={activeTools} live />
                    ) : (
                    <div className="bg-muted rounded-xl px-3 py-2">
                      <div className="flex gap-1 items-center h-4">
                        <span className="w-1.5 h-1.5 bg-muted-foreground/50 rounded-full animate-bounce [animation-delay:0ms]" />
                        <span className="w-1.5 h-1.5 bg-muted-foreground/50 rounded-full animate-bounce [animation-delay:150ms]" />
                        <span className="w-1.5 h-1.5 bg-muted-foreground/50 rounded-full animate-bounce [animation-delay:300ms]" />
                      </div>
                    </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {showRail && (
          <ChatRail
            questions={questions}
            visible={visible}
            onJump={scrollToQuestion}
          />
        )}

        {!atEnd && (
          <Button
            variant="outline"
            onClick={scrollToEnd}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 h-9 px-4 gap-2 rounded-full bg-popover text-popover-foreground shadow-md hover:bg-muted dark:bg-popover dark:hover:bg-muted"
          >
            <ArrowDown className="w-4 h-4" />
            Scroll to end
          </Button>
        )}
      </div>

      <div className="shrink-0 p-4 border-t border-border">
        <div className="max-w-4xl mx-auto">
          {pendingImage && (
            <div className="mb-2 flex items-center gap-2">
              <img
                src={`data:image/png;base64,${pendingImage}`}
                alt="upload preview"
                className="w-16 h-16 object-cover rounded-md border border-border"
              />
              <button
                onClick={() => setPendingImage(null)}
                className="text-xs text-muted-foreground hover:text-destructive"
              >
                Remove
              </button>
            </div>
          )}
          <div className="flex gap-2 items-end">
            {canUseVision && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleImageSelect}
                />
                <Button
                  size="icon"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  className="shrink-0"
                  disabled={isLoading}
                >
                  <ImagePlus className="w-4 h-4" />
                </Button>
              </>
            )}
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                isEmptyLibrary
                  ? "Add a folder or files first..."
                  : nothingTicked
                    ? "Tick at least one file in your library..."
                    : "Ask about your material..."
              }
              disabled={cannotAsk}
              rows={1}
              className="flex-1 resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary max-h-32 overflow-y-auto disabled:opacity-50"
              style={{ minHeight: "38px" }}
            />
            <Button
              size="icon"
              onClick={handleSend}
              disabled={
                (!input.trim() && !pendingImage) || isLoading || cannotAsk
              }
              className="shrink-0"
            >
              <SendHorizonal className="w-4 h-4" />
            </Button>
          </div>
          <div className="flex items-center justify-between gap-2 mt-2">
            <div className="flex items-center gap-0.5 min-w-0 flex-wrap">
              <ModelPicker disabled={isLoading} />
              <EffortPicker disabled={isLoading} />
              <SourceToggle disabled={isLoading} />
            </div>
            <p className="text-xs text-muted-foreground shrink-0 hidden sm:block">
              Shift + Enter for new line
            </p>
          </div>
          <ModelNotice />
        </div>
      </div>
    </div>
  );
}
