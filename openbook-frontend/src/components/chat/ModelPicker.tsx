import { useEffect, useMemo, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSettingsStore, type ProviderId } from "@/store/settingsStore";
import { useProvidersStore } from "@/store/providersStore";
import { ChevronDown, Cloud, HardDrive, Search, Check } from "lucide-react";
import { cn } from "@/lib/utils";

interface ModelPickerProps {
  disabled?: boolean;
}

export function ModelPicker({ disabled }: ModelPickerProps) {
  const provider = useSettingsStore((s) => s.provider);
  const modelByProvider = useSettingsStore((s) => s.modelByProvider);
  const setProvider = useSettingsStore((s) => s.setProvider);
  const setModel = useSettingsStore((s) => s.setModel);
  const setCapabilities = useSettingsStore((s) => s.setSelectedModelCapabilities);

  const providers = useProvidersStore((s) => s.providers);
  const refresh = useProvidersStore((s) => s.refresh);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  // load once, then refresh on open: Ollama can start or stop while the app
  // is running
  useEffect(() => {
    refresh();
  }, [refresh]);
  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);

  const activeModelId = modelByProvider[provider] ?? "";
  const activeProvider = providers.find((p) => p.id === provider);
  const activeLabel =
    activeProvider?.models.find((m) => m.id === activeModelId)?.label ??
    activeModelId ??
    "Select a model";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return providers;
    return providers
      .map((p) => ({
        ...p,
        models: p.models.filter(
          (m) =>
            m.label.toLowerCase().includes(q) ||
            p.label.toLowerCase().includes(q),
        ),
      }))
      .filter((p) => p.models.length > 0);
  }, [providers, search]);

  const choose = (providerId: ProviderId, modelId: string) => {
    setProvider(providerId);
    setModel(providerId, modelId);
    // drives the image button (only Ollama reports vision today)
    const model = providers
      .find((p) => p.id === providerId)
      ?.models.find((m) => m.id === modelId);
    setCapabilities(model?.capabilities ?? []);
    setOpen(false);
    setSearch("");
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2 py-1 text-xs",
            "text-muted-foreground hover:text-foreground hover:bg-muted",
            "transition-colors disabled:opacity-50",
          )}
        >
          {activeProvider?.badge === "local" ? (
            <HardDrive className="w-3 h-3" />
          ) : (
            <Cloud className="w-3 h-3" />
          )}
          <span className="max-w-[160px] truncate">{activeLabel}</span>
          <ChevronDown className="w-3 h-3 opacity-60" />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-72 p-0">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search models..."
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>

        <div className="max-h-80 overflow-y-auto py-1">
          {filtered.length === 0 && (
            <p className="px-3 py-4 text-xs text-muted-foreground text-center">
              No models found
            </p>
          )}

          {filtered.map((p) => (
            <div key={p.id}>
              <div className="flex items-center justify-between px-3 pt-2 pb-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {p.label}
                </span>
                <span
                  className={cn(
                    "text-[10px] px-1.5 py-0.5 rounded",
                    p.badge === "local"
                      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "bg-blue-500/10 text-blue-600 dark:text-blue-400",
                  )}
                  title={
                    p.badge === "local"
                      ? "Runs on your machine — nothing leaves it"
                      : "Sends the material it reads to the provider"
                  }
                >
                  {p.badge}
                </span>
              </div>

              {/* an unavailable provider still lists, so the reason is visible */}
              {!p.available && (
                <p className="px-3 pb-1.5 text-[10px] text-muted-foreground">
                  {p.reason}
                </p>
              )}
              {p.available && p.note && (
                <p className="px-3 pb-1.5 text-[10px] text-amber-600 dark:text-amber-500">
                  {p.note}
                </p>
              )}

              {p.models.map((m) => {
                const isActive = p.id === provider && m.id === activeModelId;
                return (
                  <button
                    key={`${p.id}:${m.id}`}
                    disabled={!p.available}
                    onClick={() => choose(p.id as ProviderId, m.id)}
                    className={cn(
                      "w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm",
                      "hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent",
                      "disabled:cursor-not-allowed transition-colors",
                    )}
                  >
                    <span className="flex-1 min-w-0">
                      <span className="block truncate">{m.label}</span>
                      {m.dataNotice && (
                        <span className="block text-[10px] leading-tight text-muted-foreground">
                          {m.dataNotice}
                        </span>
                      )}
                    </span>
                    {isActive && (
                      <Check className="w-3.5 h-3.5 text-primary shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
