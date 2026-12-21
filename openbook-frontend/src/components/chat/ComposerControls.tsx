import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSettingsStore, type ProviderId } from "@/store/settingsStore";
import { useActiveSelection } from "@/store/providersStore";
import { BookOpen, Check, ChevronDown, Gauge, Globe, Info } from "lucide-react";
import { cn } from "@/lib/utils";

const EFFORT_LABEL: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
  ultra: "Ultra",
};

const EFFORT_HINT: Record<string, string> = {
  low: "Fastest, lightest reasoning",
  medium: "Balanced",
  high: "Thinks more deeply",
  xhigh: "Deeper still — slower",
  max: "Most thorough — slowest and costliest",
  ultra: "Maximum, and may delegate to sub-agents",
};

const pill = cn(
  "flex items-center gap-1 rounded-md px-2 py-1 text-xs",
  "text-muted-foreground hover:text-foreground hover:bg-muted",
  "transition-colors disabled:opacity-50 disabled:hover:bg-transparent",
);

/**
 * Reasoning effort for cloud models whose runtime reports effort levels.
 * "Default" sends nothing, leaving the model's own default in place.
 */
export function EffortPicker({ disabled }: { disabled?: boolean }) {
  const { provider, model, modelId } = useActiveSelection();
  const effort = useSettingsStore((s) =>
    s.effortByModel[`${s.provider}:${modelId}`],
  );
  const setEffort = useSettingsStore((s) => s.setEffort);

  if (provider?.badge !== "cloud" || !model?.efforts?.length) return null;

  // a remembered level the model no longer offers is not sent as-is
  const current = effort && model.efforts.includes(effort) ? effort : null;
  const choose = (level: string | null) =>
    setEffort(provider.id as ProviderId, model.id, level);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button className={pill} title="How hard the model thinks">
          <Gauge className="w-3 h-3" />
          <span>{current ? EFFORT_LABEL[current] ?? current : "Default effort"}</span>
          <ChevronDown className="w-3 h-3 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuItem onSelect={() => choose(null)} className="gap-2">
          <span className="flex-1">
            <span className="block text-sm">Default</span>
            <span className="block text-[11px] text-muted-foreground">
              The model's own setting
            </span>
          </span>
          {!current && <Check className="w-3.5 h-3.5 text-primary" />}
        </DropdownMenuItem>
        {model.efforts.map((level) => (
          <DropdownMenuItem
            key={level}
            onSelect={() => choose(level)}
            className="gap-2"
          >
            <span className="flex-1">
              <span className="block text-sm">{EFFORT_LABEL[level] ?? level}</span>
              {EFFORT_HINT[level] && (
                <span className="block text-[11px] text-muted-foreground">
                  {EFFORT_HINT[level]}
                </span>
              )}
            </span>
            {current === level && <Check className="w-3.5 h-3.5 text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Where chat answers may come from. Models without a web search tool are
 * library-only whatever the setting says, so the control shows that.
 */
export function SourceToggle({ disabled }: { disabled?: boolean }) {
  const { provider } = useActiveSelection();
  const allowWeb = useSettingsStore((s) => s.allowWeb);
  const setAllowWeb = useSettingsStore((s) => s.setAllowWeb);

  const supported = provider?.supportsWeb ?? false;
  const webOn = supported && allowWeb;

  return (
    <button
      type="button"
      className={cn(pill, webOn && "text-foreground bg-muted")}
      disabled={disabled || !supported}
      onClick={() => setAllowWeb(!allowWeb)}
      aria-pressed={webOn}
      title={
        !supported
          ? "This model can only use your library"
          : webOn
            ? "Answers may also use the internet — click to use only your library"
            : "Answers use only your library — click to allow the internet too"
      }
    >
      {webOn ? <Globe className="w-3 h-3" /> : <BookOpen className="w-3 h-3" />}
      <span>{webOn ? "Library + web" : "Library only"}</span>
    </button>
  );
}

/** A quiet line under the composer for models with a data-handling caveat. */
export function ModelNotice() {
  const { model } = useActiveSelection();
  if (!model?.dataNotice) return null;
  return (
    <p className="mt-1.5 flex items-center gap-1 text-[11px] text-muted-foreground">
      <Info className="w-3 h-3 shrink-0" />
      <span>
        {model.label}: {model.dataNotice}
      </span>
    </p>
  );
}
