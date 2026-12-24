import {
  Moon,
  Sun,
  Plus,
  BookOpen,
  ChevronDown,
  Settings,
  Home,
  PanelLeft,
  PanelRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useResolvedDark, useThemeStore } from "@/store/themeStore";
import { useOpenBookStore } from "@/store/openBookStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useCallback, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useNavigate, useParams } from "@tanstack/react-router";
import { OpenBookSearch } from "./OpenBookSearch";
import {
  SettingsSheet,
  type SettingsSectionId,
} from "@/components/settings/SettingsSheet";
import { useActiveOpenBook } from "@/hooks/useActiveOpenBook";
import { useOldVersionPrompt } from "@/hooks/useOldVersionPrompt";
import { shortcutLabel, useShortcuts } from "@/hooks/useShortcuts";
import { useUIStore } from "@/store/uiStore";

type DialogView = "choice" | "create";

// The desktop shell hides the native title bar on every platform, so the
// navbar has to clear the window buttons itself: macOS draws them on the left,
// Windows/Linux on the right. In a plain browser there is nothing to clear.
const desktopPlatform = window.openbook?.platform;
const titlebarPlatformClass =
  desktopPlatform === "darwin"
    ? "titlebar-mac"
    : desktopPlatform
      ? "titlebar-overlay"
      : "";

export function Navbar() {
  const setMode = useThemeStore((s) => s.setMode);
  const isDark = useResolvedDark();
  // the quick toggle pins an explicit mode; "System" lives in Settings
  const toggleTheme = () => setMode(isDark ? "light" : "dark");

  const openBooks = useOpenBookStore((s) => s.openBooks);
  const createOpenBook = useOpenBookStore((s) => s.createOpenBook);
  const activeOpenBook = useActiveOpenBook(); // from URL param
  const { openBookId } = useParams({ strict: false });
  const canSearch = !openBookId && Object.keys(openBooks).length > 0;
  const searchRef = useRef<HTMLInputElement>(null);

  const { libraryOpen, toolsOpen, toggleLibrary, toggleTools } =
    useSettingsStore(
      useShallow((s) => ({
        libraryOpen: s.libraryOpen,
        toolsOpen: s.toolsOpen,
        toggleLibrary: s.toggleLibrary,
        toggleTools: s.toggleTools,
      })),
    );

  const [dialogOpen, setDialogOpen] = useState(false);
  const [view, setView] = useState<DialogView>("choice");
  const [name, setName] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] =
    useState<SettingsSectionId>("appearance");
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  // updates are listed with the providers
  const openUpdates = useCallback(() => {
    setSettingsSection("providers");
    setSettingsOpen(true);
  }, []);
  useOldVersionPrompt(openUpdates);
  const navigate = useNavigate();

  const handleOpen = () => {
    setView("choice");
    setName("");
    setDialogOpen(true);
  };

  const setActiveReaderTab = useUIStore((s) => s.setActiveReaderTab);
  useShortcuts({
    n: handleOpen,
    ",": openSettings,
    ...(canSearch && { f: () => searchRef.current?.select() }),
    ...(activeOpenBook && {
      b: toggleLibrary,
      "alt+b": toggleTools,
      "1": () => setActiveReaderTab("chat"),
      "2": () => setActiveReaderTab("summary"),
      "3": () => setActiveReaderTab("pdf"),
    }),
  });

  const handleClose = () => {
    setDialogOpen(false);
    setTimeout(() => setView("choice"), 200);
  };

  const handleCreate = async () => {
    if (!name.trim()) return;
    const book = await createOpenBook(name.trim()); // store: API + state + toast
    if (book) {
      setName("");
      handleClose();
      navigate({ to: "/reader/$openBookId", params: { openBookId: book.id } });
    }
  };

  const handleSwitch = (id: string) => {
    navigate({ to: "/reader/$openBookId", params: { openBookId: id } });
  };

  const handleOpenExisting = (id: string) => {
    handleSwitch(id);
    handleClose();
  };

  return (
    <>
      {/* in px, not rem: the window buttons don't move with the font size */}
      <header
        className={`titlebar h-[64px] shrink-0 flex items-center justify-between px-6 bg-card border-b border-border gap-4 ${titlebarPlatformClass}`}
      >
        {activeOpenBook && (
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleLibrary}
            aria-expanded={libraryOpen}
            aria-controls="library-panel"
            aria-label="Library panel"
            title={`${libraryOpen ? "Hide" : "Show"} library (${shortcutLabel("B")})`}
          >
            <PanelLeft className="w-4 h-4" />
          </Button>
        )}

        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate({ to: "/" })}
        >
          <Home className="w-4 h-4" />
        </Button>

        <Button
          size="sm"
          variant="outline"
          className="gap-2"
          onClick={handleOpen}
          title={`New OpenBook (${shortcutLabel("N")})`}
        >
          <Plus className="w-4 h-4" />
          New OpenBook
        </Button>

        {/* Center — active book switcher, or search on the home page */}
        <div className="flex-1 min-w-0 flex justify-center">
          {activeOpenBook ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="gap-2 font-medium max-w-xs min-w-0 shrink">
                  <BookOpen className="w-4 h-4 text-primary shrink-0" />
                  <span className="truncate">{activeOpenBook.name}</span>
                  <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="w-56">
                {Object.values(openBooks).map((ob) => (
                  <DropdownMenuItem
                    key={ob.id}
                    onClick={() => handleSwitch(ob.id)}
                    className="gap-2"
                  >
                    <BookOpen className="w-4 h-4 text-primary" />
                    <span className="flex-1 truncate">{ob.name}</span>
                    {ob.id === activeOpenBook.id && (
                      <span className="text-xs text-muted-foreground">
                        active
                      </span>
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            canSearch && <OpenBookSearch inputRef={searchRef} />
          )}
        </div>

        <Button variant="ghost" size="icon" onClick={toggleTheme}>
          {isDark ? (
            <Sun className="w-4 h-4" />
          ) : (
            <Moon className="w-4 h-4" />
          )}
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={openSettings}
          title={`Settings (${shortcutLabel(",")})`}
        >
          <Settings className="w-4 h-4" />
        </Button>

        {activeOpenBook && (
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTools}
            aria-expanded={toolsOpen}
            aria-controls="tools-panel"
            aria-label="Study tools panel"
            title={`${toolsOpen ? "Hide" : "Show"} study tools (${shortcutLabel("B", true)})`}
          >
            <PanelRight className="w-4 h-4" />
          </Button>
        )}
      </header>

      <SettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        section={settingsSection}
        onSectionChange={setSettingsSection}
      />

      <Dialog open={dialogOpen} onOpenChange={handleClose}>
        <DialogContent className="!bg-card sm:max-w-md border border-border">
          {view === "choice" && (
            <>
              <DialogHeader>
                <DialogTitle>OpenBooks</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 pt-2">
                <Button
                  className="w-full gap-2"
                  onClick={() => setView("create")}
                >
                  <Plus className="w-4 h-4" />
                  Create New OpenBook
                </Button>

                {Object.keys(openBooks).length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">
                      Your OpenBooks
                    </p>
                    <div className="space-y-1 max-h-64 overflow-y-auto">
                      {Object.values(openBooks).map((ob) => (
                        <button
                          key={ob.id}
                          onClick={() => handleOpenExisting(ob.id)}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-muted/50 transition-colors text-left"
                        >
                          <div className="w-8 h-8 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
                            <BookOpen className="w-4 h-4 text-primary" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-foreground truncate">
                              {ob.name}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {ob.documentIds.length} doc
                              {ob.documentIds.length !== 1 ? "s" : ""} ·{" "}
                              {new Date(ob.updatedAt).toLocaleDateString()}
                            </p>
                          </div>
                          {ob.id === activeOpenBook?.id && (
                            <span className="text-xs text-primary font-medium">
                              active
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {view === "create" && (
            <>
              <DialogHeader>
                <DialogTitle>New OpenBook</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 pt-2">
                <input
                  type="text"
                  placeholder="e.g. Biology Notes, Law Essay..."
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                  className="w-full px-3 py-2 text-sm rounded-md border border-border bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  autoFocus
                />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setView("choice")}>
                    Back
                  </Button>
                  <Button onClick={handleCreate} disabled={!name.trim()}>
                    Create
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
