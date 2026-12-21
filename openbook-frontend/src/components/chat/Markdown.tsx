import ReactMarkdown, { type Components } from "react-markdown";
import { FileText } from "lucide-react";

/**
 * `[lectures/week3.pdf — Page 12]`, the citation format every provider is
 * told to use. Tolerates an en dash or hyphen, "p." and page ranges.
 */
const CITATION =
  /\[([^[\]\n]+?)\s+[—–-]\s+(?:Page|Pages|p\.|pp\.)\s*(\d+(?:\s*[-–]\s*\d+)?)\]/gi;

// the placeholder href a citation link carries through the pipeline
const CITE_HREF = "#openbook-cite";

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  title?: string | null;
  children?: MdNode[];
}

function splitCitations(text: string): MdNode[] {
  const out: MdNode[] = [];
  let last = 0;
  for (const match of text.matchAll(CITATION)) {
    const [whole, file, pages] = match;
    const start = match.index ?? 0;
    if (start > last) out.push({ type: "text", value: text.slice(last, start) });
    const name = file.trim().split(/[\\/]/).pop() || file.trim();
    const range = pages.replace(/\s*[-–]\s*/, "–");
    out.push({
      type: "link",
      url: CITE_HREF,
      title: `${file.trim()} — Page ${range}`,
      children: [
        {
          type: "text",
          value: `${name} · ${range.includes("–") ? "pp." : "p."} ${range}`,
        },
      ],
    });
    last = start + whole.length;
  }
  if (last === 0) return [{ type: "text", value: text }];
  if (last < text.length) out.push({ type: "text", value: text.slice(last) });
  return out;
}

/**
 * Rewrites citations inside text nodes only. Code, inline code and existing
 * links are separate node types, so a bracket in a code sample is untouched.
 */
function remarkCitations() {
  const walk = (node: MdNode) => {
    if (!node.children || node.type === "link" || node.type === "linkReference") {
      return;
    }
    node.children = node.children.flatMap((child) => {
      if (child.type === "text" && child.value) return splitCitations(child.value);
      walk(child);
      return [child];
    });
  };
  return (tree: MdNode) => walk(tree);
}

const components: Components = {
  a: ({ href, title, children }) => {
    if (href === CITE_HREF) {
      return (
        <span
          title={title ?? undefined}
          className="not-prose mx-0.5 inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-border bg-background/70 px-1.5 py-px align-baseline text-[11px] font-medium leading-4 text-muted-foreground"
        >
          <FileText className="h-2.5 w-2.5 shrink-0" />
          {children}
        </span>
      );
    }
    // web sources: always leave the app for the system browser
    return (
      <a href={href} title={title ?? undefined} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    );
  },
};

export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkCitations]} components={components}>
      {children}
    </ReactMarkdown>
  );
}
