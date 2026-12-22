import { useRef, useState } from "react";
import {
  useOpenBookStore,
  useBookDocuments,
  useBookRoots,
} from "@/store/openBookStore";
import { useActiveOpenBook } from "@/hooks/useActiveOpenBook";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  FileText,
  FileCode,
  FilePlus,
  Folder,
  FolderPlus,
  RefreshCw,
  Trash2,
  Unlink,
  Loader2,
  CheckSquare,
  Square,
  MinusSquare,
} from "lucide-react";
import {
  canPickFolder,
  pickFolder,
  type FolderPreview,
} from "@/api/client";
import { toast } from "sonner";

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const KIND_ICON = {
  pdf: FileText,
  docx: FileText,
  text: FileCode,
} as const;

export function LeftSidebar() {
  const linkFolder = useOpenBookStore((s) => s.linkFolder);
  const unlinkFolder = useOpenBookStore((s) => s.unlinkFolder);
  const uploadFiles = useOpenBookStore((s) => s.uploadFiles);
  const reindexLibrary = useOpenBookStore((s) => s.reindexLibrary);
  const removeDocument = useOpenBookStore((s) => s.removeDocument);
  const setDocumentsIncluded = useOpenBookStore((s) => s.setDocumentsIncluded);

  const activeOpenBook = useActiveOpenBook();
  const documents = useBookDocuments(activeOpenBook?.id);
  const roots = useBookRoots(activeOpenBook?.id);

  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  // a folder the user picked but has not confirmed linking yet
  const [pending, setPending] = useState<FolderPreview | null>(null);

  const managedRootId = roots.find((r) => r.kind === "managed")?.id;
  const includedCount = documents.filter((d) => d.included).length;
  const allIncluded = documents.length > 0 && includedCount === documents.length;
  const linkedRoots = roots.filter((r) => r.kind === "linked");

  const handlePickFolder = async () => {
    if (!activeOpenBook) return;
    const preview = await pickFolder();
    if (!preview) return; // cancelled
    if (preview.error) {
      toast.error(preview.error);
      return;
    }
    if (preview.fileCount === 0) {
      toast.warning("That folder has no readable study material in it.");
      return;
    }
    setPending(preview);
  };

  const confirmLink = async () => {
    if (!activeOpenBook || !pending) return;
    setBusy(true);
    try {
      await linkFolder(activeOpenBook.id, pending.path);
      setPending(null);
    } catch {
      // store surfaces the toast
    } finally {
      setBusy(false);
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length || !activeOpenBook) return;
    setBusy(true);
    try {
      await uploadFiles(activeOpenBook.id, Array.from(files));
    } catch {
      // store surfaces the toast
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleRescan = async () => {
    if (!activeOpenBook) return;
    setBusy(true);
    try {
      await reindexLibrary(activeOpenBook.id);
    } finally {
      setBusy(false);
    }
  };

  if (!activeOpenBook) {
    return (
      <div className="h-full w-full border-r border-border flex items-center justify-center p-4">
        <p className="text-xs text-muted-foreground text-center">
          Select or create an OpenBook to get started
        </p>
      </div>
    );
  }

  return (
    <div className="h-full w-full border-r border-border flex flex-col overflow-hidden">
      <div className="p-4 shrink-0 space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Library
          </p>
          <button
            onClick={handleRescan}
            disabled={busy}
            title="Rescan folders for changes"
            className="text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {canPickFolder() && (
          <Button
            size="sm"
            className="w-full gap-2"
            disabled={busy}
            onClick={handlePickFolder}
          >
            <FolderPlus className="w-3.5 h-3.5" />
            Add Folder
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          className="w-full gap-2"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          <FilePlus className="w-3.5 h-3.5" />
          Add Files
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json,.html,.py,.js,.ts,.tsx,.java,.c,.cpp,.go,.rs,.rb,.sh,.sql"
          multiple
          hidden
          onChange={(e) => handleFiles(e.target.files)}
        />
      </div>

      <Separator />

      {linkedRoots.length > 0 && (
        <>
          <div className="px-2 py-2 space-y-1 shrink-0">
            {linkedRoots.map((root) => {
              const count = documents.filter((d) => d.rootId === root.id).length;
              return (
                <div
                  key={root.id}
                  className="flex items-center gap-2 px-2 py-1.5 rounded-md group hover:bg-muted/50"
                >
                  <Folder className="w-3.5 h-3.5 text-primary shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p
                      className="text-xs text-foreground truncate"
                      title={root.path}
                    >
                      {root.path.split("/").filter(Boolean).pop()}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {count} file{count === 1 ? "" : "s"}
                      {/* older saved state has no value here, so not `!` */}
                      {root.available === false && (
                        <span className="text-amber-600 dark:text-amber-500">
                          {" "}
                          · Not connected
                        </span>
                      )}
                    </p>
                  </div>
                  <button
                    title="Unlink this folder (files on disk are kept)"
                    onClick={() => unlinkFolder(activeOpenBook.id, root.id)}
                    className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
          <Separator />
        </>
      )}

      {documents.length > 0 && (
        <>
          <div className="px-4 py-2 shrink-0 space-y-1">
            <button
              onClick={() =>
                setDocumentsIncluded(activeOpenBook.id, "all", !allIncluded)
              }
              className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {allIncluded ? (
                <CheckSquare className="w-3.5 h-3.5 text-primary" />
              ) : includedCount === 0 ? (
                <Square className="w-3.5 h-3.5" />
              ) : (
                <MinusSquare className="w-3.5 h-3.5 text-primary" />
              )}
              {allIncluded
                ? "All files used by AI"
                : `${includedCount} of ${documents.length} files used by AI`}
            </button>
          </div>
          <Separator />
        </>
      )}

      <div className="flex-1 overflow-y-auto p-2">
        {documents.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2 px-4 text-center">
            <Folder className="w-8 h-8 opacity-20" />
            <p className="text-xs">No material yet</p>
            <p className="text-[10px] opacity-70">
              {canPickFolder()
                ? "Link a folder of notes, or add files directly."
                : "Add files to get started."}
            </p>
          </div>
        ) : (
          <div className="space-y-0.5">
            {documents.map((doc) => {
              const Icon = KIND_ICON[doc.kind] ?? FileText;
              const isManaged = doc.rootId === managedRootId;
              return (
                <div
                  key={doc.id}
                  onClick={() =>
                    setDocumentsIncluded(activeOpenBook.id, [doc.id], !doc.included)
                  }
                  className={`flex items-center gap-2 px-2 py-1.5 rounded-md group cursor-pointer hover:bg-muted/50 ${
                    doc.included ? "bg-primary/5" : "opacity-60"
                  }`}
                >
                  {doc.included ? (
                    <CheckSquare className="w-3.5 h-3.5 text-primary shrink-0" />
                  ) : (
                    <Square className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  )}
                  <Icon className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p
                      className="text-xs text-foreground truncate"
                      title={doc.relPath}
                    >
                      {doc.relPath}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {formatBytes(doc.size)}
                    </p>
                  </div>
                  {isManaged && (
                    <button
                      title="Delete this file"
                      onClick={(e) => {
                        e.stopPropagation(); // don't also toggle the tick
                        removeDocument(activeOpenBook.id, doc.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/*
        Linking a folder exposes everything under it to whichever model is
        selected — including cloud ones. Show the scope before committing.
      */}
      <Dialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Link this folder?</DialogTitle>
          </DialogHeader>
          {pending && (
            <div className="space-y-4">
              <p className="text-xs font-mono break-all text-muted-foreground">
                {pending.path}
              </p>
              <div className="rounded-lg border border-border p-3 space-y-1.5">
                <p className="text-sm text-foreground">
                  {pending.fileCount} file{pending.fileCount === 1 ? "" : "s"} ·{" "}
                  {formatBytes(pending.totalBytes)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {pending.byKind.pdf} PDF · {pending.byKind.docx} Word ·{" "}
                  {pending.byKind.text} text
                  {pending.skipped > 0 && ` · ${pending.skipped} unsupported`}
                </p>
              </div>
              {pending.truncated && (
                <p className="text-xs text-amber-600 dark:text-amber-500">
                  This folder is very large and only part of it will be indexed.
                  A narrower folder will work better.
                </p>
              )}
              {pending.copiesTakeSpace && (
                <p className="text-xs text-amber-600 dark:text-amber-500">
                  This folder is on another drive. If you use Claude or Codex,
                  OpenBook keeps a copy of the ticked files on this computer,
                  up to {formatBytes(pending.totalBytes)}.
                </p>
              )}
              <p className="text-xs text-muted-foreground leading-relaxed">
                Everything in this folder becomes readable by the model you
                choose. Local models keep it on your machine; Claude and Codex
                send what they read to their providers.
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPending(null)}
                >
                  Cancel
                </Button>
                <Button size="sm" disabled={busy} onClick={confirmLink}>
                  {busy ? "Linking..." : "Link folder"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
