import { useState } from "react";
import {
  useOpenBookStore,
  useBookDocuments,
  useBookSummaries,
} from "@/store/openBookStore";
import { Button } from "@/components/ui/button";
import { FileText, Sparkles, Trash2 } from "lucide-react";
import { Markdown } from "@/components/chat/Markdown";
import { useActiveOpenBook } from "@/hooks/useActiveOpenBook";

interface SummaryPanelProps {
  openBookId: string;
}

export function SummaryPanel({ openBookId }: SummaryPanelProps) {
  const generateSummary = useOpenBookStore((s) => s.generateSummary);
  const removeSummary = useOpenBookStore((s) => s.removeSummary);
  const book = useActiveOpenBook();
  const documents = useBookDocuments(openBookId);
  const summaries = useBookSummaries(openBookId);

  const [isLoading, setIsLoading] = useState(false);

  if (!book) return null;

  const handleGenerate = async () => {
    if (!documents.some((d) => d.included) || isLoading) return;
    setIsLoading(true);
    try {
      await generateSummary(openBookId);
    } catch {
      // store handles toast
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          {documents.filter((d) => d.included).length} of {documents.length} files in use
        </p>
        <Button
          size="sm"
          className="gap-2"
          onClick={handleGenerate}
          disabled={isLoading || !documents.some((d) => d.included)}
        >
          <Sparkles className="w-3.5 h-3.5" />
          {isLoading ? "Generating..." : "Generate Summary"}
        </Button>
      </div>

      {documents.length === 0 && (
        <div className="text-center py-12 text-muted-foreground">
          <FileText className="w-8 h-8 mx-auto mb-2 opacity-20" />
          <p className="text-xs">Tick some files in your library first</p>
        </div>
      )}

      {summaries.length === 0 && documents.length > 0 && (
        <div className="text-center py-12 text-muted-foreground">
          <Sparkles className="w-8 h-8 mx-auto mb-2 opacity-20" />
          <p className="text-xs">Click generate to summarise your documents</p>
        </div>
      )}

      <div className="space-y-4">
        {summaries.map((summary) => (
          <div
            key={summary.id}
            className="rounded-lg border border-border bg-card p-4 space-y-2"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">
                {new Date(summary.createdAt).toLocaleDateString()}
              </p>
              <Button
                variant="ghost"
                size="icon"
                className="w-6 h-6 text-muted-foreground hover:text-destructive"
                onClick={() => removeSummary(openBookId, summary.id)}
              >
                <Trash2 className="w-3 h-3" />
              </Button>
            </div>
            <div className="prose prose-sm dark:prose-invert max-w-none text-foreground">
              <Markdown>{summary.content}</Markdown>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
