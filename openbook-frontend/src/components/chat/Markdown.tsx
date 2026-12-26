import ReactMarkdown, { type Components } from "react-markdown";
import { FileText } from "lucide-react";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { Interactive } from "@/components/interactive/Interactive";
import { Diagram } from "./Diagram";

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
  lang?: string | null;
  position?: { start: { offset?: number }; end: { offset?: number } };
  data?: { hName: string; hProperties: Record<string, string> };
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

/** Tables are not part of basic Markdown, which shows them as rows of pipes. */
function remarkTables(this: { data(): object }) {
  const data = this.data() as Record<string, unknown[] | undefined>;
  (data.micromarkExtensions ??= []).push(gfmTable());
  (data.fromMarkdownExtensions ??= []).push(gfmTableFromMarkdown());
}

/**
 * Turns ```mermaid and ```interactive blocks into <figure> elements, which
 * Markdown itself never produces, for the component below to draw. While an
 * answer is arriving, a block is not ready until its closing fence has.
 */
function remarkVisuals({ streaming }: { streaming: boolean }) {
  return (tree: MdNode, file: { toString(): string }) => {
    const source = file.toString();
    const walk = (node: MdNode) => {
      node.children = node.children?.map((child) => {
        const lang = child.lang?.toLowerCase() ?? "";
        if (child.type !== "code" || !["mermaid", "interactive"].includes(lang)) {
          walk(child);
          return child;
        }
        const { start, end } = child.position ?? {};
        const block = source.slice(start?.offset, end?.offset);
        const closed = /\n[ \t>]*(?:`{3,}|~{3,})[ \t]*$/.test(block);
        return {
          type: "visual",
          data: {
            hName: "figure",
            hProperties: {
              "data-lang": lang,
              "data-source": child.value ?? "",
              "data-ready": String(closed || !streaming),
            },
          },
          children: [],
        };
      });
    };
    walk(tree);
  };
}

const components: Components = {
  figure: (props) => {
    const data = props as Record<`data-${string}`, string | undefined>;
    const Visual = data["data-lang"] === "interactive" ? Interactive : Diagram;
    return (
      <Visual
        source={data["data-source"] ?? ""}
        ready={data["data-ready"] === "true"}
      />
    );
  },
  // scrolls sideways when the columns do not fit, instead of the whole chat
  table: ({ children }) => (
    <div className="my-3 max-w-full overflow-x-auto rounded-lg border border-border bg-card">
      <table className="my-0 text-sm [&_td]:min-w-[6.5rem] [&_td]:px-3 [&_td]:py-2 [&_th]:min-w-[6.5rem] [&_th]:bg-secondary [&_th]:px-3 [&_th]:py-2 [&_thead]:border-border [&_tr]:border-border">
        {children}
      </table>
    </div>
  ),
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

export function Markdown({
  children,
  streaming = false,
}: {
  children: string;
  /** the text is still arriving, so its last block may be half written */
  streaming?: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkTables, remarkCitations, [remarkVisuals, { streaming }]]}
      components={components}
    >
      {children}
    </ReactMarkdown>
  );
}
