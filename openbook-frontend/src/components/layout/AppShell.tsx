import { useRef, useState, useCallback } from "react";
import { Navbar } from "./Navbar";
import { LeftSidebar } from "./LeftSidebar";
import { RightSidebar } from "./RightSidebar";
import { useParams } from "@tanstack/react-router";
import { useSettingsStore } from "@/store/settingsStore";

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const [leftWidth, setLeftWidth] = useState(260);
  const [rightWidth, setRightWidth] = useState(280);
  const containerRef = useRef<HTMLDivElement>(null);

  const MIN_SIDEBAR_WIDTH = 180;
  const MAX_SIDEBAR_WIDTH = 480;

  const { openBookId } = useParams({ strict: false });
  const isReader = openBookId !== undefined;
  const libraryOpen = useSettingsStore((s) => s.libraryOpen);
  const toolsOpen = useSettingsStore((s) => s.toolsOpen);

  const startLeftResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = leftWidth;

      const onMouseMove = (e: MouseEvent) => {
        const delta = e.clientX - startX;
        const newWidth = Math.min(Math.max(startWidth + delta, 180), 480);
        setLeftWidth(newWidth);
      };

      const onMouseUp = () => {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [leftWidth],
  );

  const startRightResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = rightWidth;

      const onMouseMove = (e: MouseEvent) => {
        const delta = startX - e.clientX;
        const newWidth = Math.min(
          Math.max(startWidth + delta, MIN_SIDEBAR_WIDTH),
          MAX_SIDEBAR_WIDTH,
        );
        setRightWidth(newWidth);
      };

      const onMouseUp = () => {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [rightWidth],
  );

  return (
    <div className="flex flex-col h-screen w-screen bg-background overflow-hidden">
      <Navbar />
      <div ref={containerRef} className="flex flex-1 overflow-hidden">
        {/*
          Closed sidebars are hidden, not removed: they hold the open dialogs
          and anything still being generated.
        */}
        {/* Left sidebar */}
        {isReader && (
          <div
            id="library-panel"
            hidden={!libraryOpen}
            style={{ width: leftWidth, minWidth: leftWidth }}
            className="h-full overflow-hidden"
          >
            <LeftSidebar />
          </div>
        )}

        {/* Left resize handle */}
        {isReader && libraryOpen && (
          <div
            onMouseDown={startLeftResize}
            className="w-1 bg-border hover:bg-primary transition-colors cursor-col-resize shrink-0"
          />
        )}

        {/* Main content */}
        <div className="flex-1 h-full overflow-y-auto p-6">{children}</div>

        {/* Right resize handle */}
        {isReader && toolsOpen && (
          <div
            onMouseDown={startRightResize}
            className="w-1 bg-border hover:bg-primary transition-colors cursor-col-resize shrink-0"
          />
        )}

        {/* Right sidebar */}
        {isReader && (
          <div
            id="tools-panel"
            hidden={!toolsOpen}
            style={{ width: rightWidth, minWidth: rightWidth }}
            className="h-full overflow-hidden"
          >
            <RightSidebar />
          </div>
        )}
      </div>
    </div>
  );
}
