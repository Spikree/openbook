import { useContext } from "react";
import { Button } from "@/components/ui/button";
import { AskAgain } from "@/lib/askAgain";

/** In place of something the AI wrote that could not be shown. */
export function VisualFailed({
  message,
  request,
  source,
}: {
  message: string;
  /** what to ask the AI for */
  request: string;
  source: string;
}) {
  const askAgain = useContext(AskAgain);
  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between gap-3">
        <p>{message}</p>
        {askAgain && (
          <Button variant="outline" size="sm" onClick={() => askAgain(request)}>
            Try again
          </Button>
        )}
      </div>
      <details className="text-muted-foreground">
        <summary className="cursor-pointer">Show what the AI wrote</summary>
        <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono">
          {source}
        </pre>
      </details>
    </div>
  );
}
