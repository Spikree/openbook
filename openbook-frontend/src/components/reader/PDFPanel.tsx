import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBookDocuments } from "@/store/openBookStore";
import { FileText } from "lucide-react";
import { Document, Page, pdfjs } from "react-pdf";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { api } from "@/api/client";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

// Bundled with the app rather than fetched from a CDN: a desktop study app has
// to open PDFs offline, and shouldn't phone a third party on every open.
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

/** Vertical space between pages, px. */
const PAGE_GAP = 16;
const MAX_PAGE_WIDTH = 900;
const SIDE_PADDING = 32;
/** Pages rendered beyond the viewport, in screen-heights, each direction. */
const OVERSCAN_SCREENS = 1.5;
/** US Letter, used until a document's real page sizes are known. */
const FALLBACK_RATIO = 11 / 8.5;

interface PDFPanelProps {
  openBookId: string;
}

export function PDFPanel({ openBookId }: PDFPanelProps) {
  // only PDFs render in the viewer; text and docx are for the model to read
  const documents = useBookDocuments(openBookId).filter((d) => d.kind === "pdf");

  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);

  // derive the effective selection instead of syncing state:
  // falls back to the first document when nothing is picked yet
  // (documents can arrive after mount) or the pick was deleted
  const effectiveDocId =
    selectedDocId && documents.some((d) => d.id === selectedDocId)
      ? selectedDocId
      : (documents[0]?.id ?? null);

  const selectedDoc = documents.find((d) => d.id === effectiveDocId);

  if (documents.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-muted-foreground">
        <FileText className="w-8 h-8 mb-2 opacity-20" />
        <p className="text-sm">No PDFs in this OpenBook</p>
        <p className="text-xs mt-1">Link a folder or add files in your library</p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {documents.length > 1 && (
        <div className="shrink-0 flex gap-2 px-4 py-2 border-b border-border overflow-x-auto">
          {documents.map((doc) => (
            <button
              key={doc.id}
              onClick={() => setSelectedDocId(doc.id)}
              className={`shrink-0 text-xs px-3 py-1.5 rounded-md transition-colors ${
                effectiveDocId === doc.id
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              }`}
            >
              {doc.name}
            </button>
          ))}
        </div>
      )}

      {selectedDoc && (
        // keyed by document so switching files starts fresh at the top
        <ScrollingDocument key={selectedDoc.id} url={api.getFileUrl(selectedDoc.id)} />
      )}
    </div>
  );
}

/**
 * Every page is laid out at its real height so the scrollbar is accurate, but
 * only the pages near the viewport are actually rendered — a 500-page textbook
 * would otherwise render 500 canvases and text layers at once.
 */
function ScrollingDocument({ url }: { url: string }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  // height / width of each page, filled in as the document reports them
  const [ratios, setRatios] = useState<number[]>([]);
  const [loadError, setLoadError] = useState(false);

  // track the scroll container's size, so pages fit the panel as it resizes
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setContainerWidth(entry.contentRect.width);
      setViewportHeight(entry.contentRect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Scroll events are already delivered at most once per frame, so no extra
  // batching. (requestAnimationFrame was used here first, but Chromium pauses
  // it for windows that are not visible, which froze the page tracking.)
  const onScroll = useCallback(() => {
    if (scrollRef.current) setScrollTop(scrollRef.current.scrollTop);
  }, []);

  const onLoadSuccess = useCallback(async (pdf: PDFDocumentProxy) => {
    // lay every page out at a provisional size immediately…
    setRatios(Array(pdf.numPages).fill(FALLBACK_RATIO));
    // …then correct each page to its real proportions. Reading page sizes
    // does not render anything, so this is cheap even for long documents.
    for (let i = 1; i <= pdf.numPages; i++) {
      try {
        const page = await pdf.getPage(i);
        const { width, height } = page.getViewport({ scale: 1 });
        setRatios((prev) => {
          if (prev.length !== pdf.numPages || prev[i - 1] === height / width) return prev;
          const next = [...prev];
          next[i - 1] = height / width;
          return next;
        });
      } catch {
        /* keep the provisional ratio for an unreadable page */
      }
    }
  }, []);

  const pageWidth = Math.max(
    0,
    Math.min(containerWidth - SIDE_PADDING, MAX_PAGE_WIDTH),
  );

  // top offset of every page, derived from the ratios and the current width
  const offsets = useMemo(() => {
    const tops: number[] = [];
    let y = PAGE_GAP;
    for (const r of ratios) {
      tops.push(y);
      y += r * pageWidth + PAGE_GAP;
    }
    return { tops, total: y };
  }, [ratios, pageWidth]);

  const numPages = ratios.length;
  const heightOf = (i: number) => ratios[i] * pageWidth;

  const overscan = viewportHeight * OVERSCAN_SCREENS;
  const renderFrom = scrollTop - overscan;
  const renderTo = scrollTop + viewportHeight + overscan;

  // the current page is the one crossing the upper third of the viewport
  const probe = scrollTop + viewportHeight / 3;
  let currentPage = 1;
  for (let i = 0; i < numPages; i++) {
    if (offsets.tops[i] <= probe) currentPage = i + 1;
    else break;
  }

  return (
    <div className="relative flex-1 min-h-0">
      {numPages > 0 && (
        <div className="pointer-events-none absolute top-3 right-6 z-10 rounded-md bg-card/90 px-2.5 py-1 text-xs text-muted-foreground shadow-sm border border-border">
          Page {currentPage} of {numPages}
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="h-full overflow-y-auto bg-muted/40"
      >
        <Document
          file={url}
          onLoadSuccess={onLoadSuccess}
          onLoadError={() => setLoadError(true)}
          loading={
            <p className="py-10 text-center text-sm text-muted-foreground">
              Loading PDF...
            </p>
          }
          error={
            <p className="py-10 text-center text-sm text-muted-foreground">
              Failed to load PDF
            </p>
          }
        >
          {!loadError && pageWidth > 0 && (
            <div className="relative mx-auto" style={{ height: offsets.total, width: pageWidth }}>
              {ratios.map((_, i) => {
                const top = offsets.tops[i];
                const height = heightOf(i);
                const visible = top + height >= renderFrom && top <= renderTo;
                return (
                  <div
                    key={i}
                    className="absolute left-0 bg-white shadow-sm"
                    style={{ top, width: pageWidth, height }}
                  >
                    {visible && (
                      <Page
                        pageNumber={i + 1}
                        width={pageWidth}
                        renderTextLayer
                        renderAnnotationLayer
                        loading={null}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Document>
      </div>
    </div>
  );
}
