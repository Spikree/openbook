import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Search, X } from "lucide-react";
import { shortcutLabel } from "@/hooks/useShortcuts";
import { searchOpenBooks } from "@/lib/searchOpenBooks";
import { useOpenBookStore } from "@/store/openBookStore";
import { useUIStore } from "@/store/uiStore";

/** Filters the cards on the home page. */
export function OpenBookSearch({
  inputRef,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const openBooks = useOpenBookStore((s) => s.openBooks);
  const query = useUIStore((s) => s.homeSearch);
  const setQuery = useUIStore((s) => s.setHomeSearch);
  const navigate = useNavigate();

  // start fresh the next time the home page opens
  useEffect(() => () => setQuery(""), [setQuery]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") setQuery("");
    // Enter also confirms a word in Chinese, Japanese and Korean keyboards
    if (e.key !== "Enter" || e.nativeEvent.isComposing || !query.trim()) return;
    const [first] = searchOpenBooks(openBooks, query);
    if (first) {
      navigate({ to: "/reader/$openBookId", params: { openBookId: first.id } });
    }
  };

  return (
    <div className="relative w-full max-w-sm">
      <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
      <input
        ref={inputRef}
        type="text"
        role="searchbox"
        aria-label="Search your OpenBooks"
        title={`Search your OpenBooks (${shortcutLabel("F")})`}
        placeholder="Search OpenBooks"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={handleKeyDown}
        className="w-full text-ellipsis rounded-lg border border-border bg-background py-2 px-9 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
      />
      {query && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setQuery("");
            inputRef.current?.focus();
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
