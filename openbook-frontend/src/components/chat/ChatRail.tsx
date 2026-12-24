import { memo, useEffect, useRef } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface ChatRailProps {
  questions: { id: string; text: string }[];
  /** range of questions on screen, drawn brighter */
  visible: { first: number; last: number };
  onJump: (index: number) => void;
}

/** One line per question in the chat: hover to preview it, click to go there. */
export const ChatRail = memo(function ChatRail({
  questions,
  visible,
  onJump,
}: ChatRailProps) {
  const railRef = useRef<HTMLElement>(null);
  // the one line the Tab key stops at; arrow keys move between the rest
  const current = Math.min(visible.last, questions.length - 1);

  // a very long chat has more lines than fit, so keep the current one in view
  useEffect(() => {
    const buttons = railRef.current?.querySelectorAll("button");
    buttons?.[current]?.scrollIntoView({ block: "nearest" });
  }, [current, questions.length]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const buttons = Array.from(
      railRef.current?.querySelectorAll("button") ?? [],
    );
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = {
      ArrowUp: at - 1,
      ArrowDown: at + 1,
      Home: 0,
      End: buttons.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <TooltipProvider delayDuration={100}>
      <nav
        ref={railRef}
        aria-label="Questions in this chat"
        onKeyDown={handleKeyDown}
        className="no-scrollbar absolute inset-y-0 left-0 w-8 flex flex-col py-4 overflow-y-auto"
      >
        {questions.map((q, i) => {
          const onScreen = i >= visible.first && i <= visible.last;
          return (
            <Tooltip key={q.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => onJump(i)}
                  tabIndex={i === current ? 0 : -1}
                  aria-label={`Go to question ${i + 1}: ${q.text.slice(0, 80)}`}
                  aria-current={i === current ? "true" : undefined}
                  className="group h-2 min-h-1.5 w-full shrink flex items-center pl-3 first:mt-auto last:mb-auto focus:outline-none"
                >
                  <span
                    className={cn(
                      "h-0.5 w-2 rounded-full transition-all group-hover:w-4 group-hover:bg-primary group-focus-visible:w-4 group-focus-visible:bg-primary",
                      onScreen ? "bg-foreground/80" : "bg-muted-foreground/40",
                    )}
                  />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                <span className="line-clamp-3 break-words">{q.text}</span>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </nav>
    </TooltipProvider>
  );
});
