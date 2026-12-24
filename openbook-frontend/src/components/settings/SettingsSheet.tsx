import { Accessibility, Bot, Heart, Palette, Volume2, XIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { AccessibilitySection } from "./AccessibilitySection";
import { AppearanceSection } from "./AppearanceSection";
import { ProvidersSection } from "./ProvidersSection";
import { ReadAloudSection } from "./ReadAloudSection";
import { SupportSection } from "./SupportSection";

const SECTIONS = [
  { id: "appearance", label: "Appearance", Icon: Palette, Section: AppearanceSection },
  { id: "accessibility", label: "Accessibility", Icon: Accessibility, Section: AccessibilitySection },
  { id: "providers", label: "AI providers", Icon: Bot, Section: ProvidersSection },
  { id: "read-aloud", label: "Read aloud", Icon: Volume2, Section: ReadAloudSection },
  { id: "support", label: "Support", Icon: Heart, Section: SupportSection },
] as const;

export type SettingsSectionId = (typeof SECTIONS)[number]["id"];

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  section: SettingsSectionId;
  onSectionChange: (section: SettingsSectionId) => void;
}

export function SettingsSheet({
  open,
  onOpenChange,
  section,
  onSectionChange,
}: SettingsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* sized in px, so it holds still while the font size is being changed */}
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="block p-0 overflow-hidden border border-border w-[calc(100vw-64px)] max-w-[1000px] sm:max-w-[1000px] h-[min(720px,calc(100vh-64px))]"
      >
        <Tabs.Root
          orientation="vertical"
          value={section}
          onValueChange={(id) => onSectionChange(id as SettingsSectionId)}
          className="flex h-full"
        >
          <Tabs.List
            aria-label="Settings sections"
            className="w-max min-w-[220px] shrink-0 overflow-y-auto border-r border-border bg-muted/50 p-3 space-y-1"
          >
            {SECTIONS.map(({ id, label, Icon }) => (
              <Tabs.Trigger
                key={id}
                value={id}
                className="group w-full flex items-center gap-3 rounded-lg px-3 py-2 text-left text-sm whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[state=active]:bg-primary/20 data-[state=active]:font-medium data-[state=active]:text-foreground"
              >
                <Icon className="w-4 h-4 shrink-0 group-data-[state=active]:text-primary" />
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>

          <div className="flex-1 min-w-0 flex flex-col">
            <div className="shrink-0 flex items-center justify-between border-b border-border py-3 pl-6 pr-3">
              <DialogTitle className="flex items-center gap-2 text-sm">
                <span className="font-normal text-muted-foreground">Settings</span>
                <span className="font-normal text-muted-foreground">/</span>
                {SECTIONS.find((s) => s.id === section)?.label}
              </DialogTitle>
              <DialogClose asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Close settings">
                  <XIcon />
                </Button>
              </DialogClose>
            </div>

            {/* all stay mounted, so switching never loses a half-filled form */}
            {SECTIONS.map(({ id, Section }) => (
              <Tabs.Content
                key={id}
                value={id}
                forceMount
                tabIndex={-1}
                className="flex-1 min-h-0 overflow-y-auto focus:outline-none data-[state=inactive]:hidden"
              >
                <div className="max-w-[680px] mx-auto p-6 space-y-8">
                  <Section open={open} />
                </div>
              </Tabs.Content>
            ))}
          </div>
        </Tabs.Root>
      </DialogContent>
    </Dialog>
  );
}
