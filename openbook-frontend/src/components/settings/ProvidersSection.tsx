import { useCallback, useEffect, useState } from "react";
import {
  api,
  type CustomProvider,
  type ProviderStatus,
  type ProviderTestResult,
} from "@/api/client";
import { useSettingsStore } from "@/store/settingsStore";
import { useUpdatesStore } from "@/store/updatesStore";
import { ProgramUpdateRow } from "./ProgramUpdateRow";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Bot,
  CheckCircle2,
  Cloud,
  HardDrive,
  Loader2,
  Plus,
  Trash2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * Prefills for common OpenAI-compatible endpoints. Everything stays editable —
 * any service that speaks the Chat Completions API works via "Custom".
 */
const PRESETS = [
  { label: "OpenRouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1", needsKey: true },
  { label: "OpenAI", name: "OpenAI", url: "https://api.openai.com/v1", needsKey: true },
  { label: "Google Gemini", name: "Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", needsKey: true },
  { label: "Groq", name: "Groq", url: "https://api.groq.com/openai/v1", needsKey: true },
  { label: "Mistral", name: "Mistral", url: "https://api.mistral.ai/v1", needsKey: true },
  { label: "DeepSeek", name: "DeepSeek", url: "https://api.deepseek.com/v1", needsKey: true },
  { label: "Together AI", name: "Together", url: "https://api.together.xyz/v1", needsKey: true },
  { label: "LM Studio (local)", name: "LM Studio", url: "http://localhost:1234/v1", needsKey: false },
  { label: "Custom endpoint", name: "", url: "", needsKey: false },
] as const;

const BUILT_IN = new Set(["claude", "codex", "ollama"]);

const inputClass =
  "w-full px-3 py-2 text-sm rounded-md border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary";

function TestBadge({ result }: { result: ProviderTestResult }) {
  return result.ok ? (
    <p className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
      <CheckCircle2 className="w-3.5 h-3.5" />
      Connected — {result.model_count} model{result.model_count === 1 ? "" : "s"} available
    </p>
  ) : (
    <p className="flex items-center gap-1.5 text-xs text-destructive">
      <XCircle className="w-3.5 h-3.5" />
      {result.error ?? "Could not connect"}
    </p>
  );
}

export function ProvidersSection({ open }: { open: boolean }) {
  const ollamaUrl = useSettingsStore((s) => s.ollamaUrl);
  const setOllamaUrl = useSettingsStore((s) => s.setOllamaUrl);
  const activeProvider = useSettingsStore((s) => s.provider);
  const setProvider = useSettingsStore((s) => s.setProvider);

  const [builtIns, setBuiltIns] = useState<ProviderStatus[]>([]);
  const [custom, setCustom] = useState<CustomProvider[]>([]);
  const [loading, setLoading] = useState(false);

  // add form
  const [adding, setAdding] = useState(false);
  const [presetIndex, setPresetIndex] = useState(0);
  const [name, setName] = useState<string>(PRESETS[0].name);
  const [baseUrl, setBaseUrl] = useState<string>(PRESETS[0].url);
  const [apiKey, setApiKey] = useState("");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<ProviderTestResult | null>(null);

  const load = useCallback(async () => {
    try {
      const [{ providers }, { providers: customList }] = await Promise.all([
        api.getProviders(),
        api.listCustomProviders(),
      ]);
      setBuiltIns(providers.filter((p) => BUILT_IN.has(p.id)));
      setCustom(customList);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  /** For user actions — shows the spinner while it reloads. */
  const refresh = useCallback(async () => {
    setLoading(true);
    await load();
  }, [load]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    Promise.all([api.getProviders(), api.listCustomProviders()])
      .then(([{ providers }, { providers: customList }]) => {
        if (cancelled) return;
        setBuiltIns(providers.filter((p) => BUILT_IN.has(p.id)));
        setCustom(customList);
      })
      .catch((err) => !cancelled && toast.error(String(err)));
    return () => {
      cancelled = true;
    };
  }, [open]);

  const refreshUpdates = useUpdatesStore((s) => s.refresh);
  useEffect(() => {
    // versions are extra information here, so a failed check stays quiet
    if (open) refreshUpdates().catch(() => {});
  }, [open, refreshUpdates]);

  const choosePreset = (i: number) => {
    setPresetIndex(i);
    setName(PRESETS[i].name);
    setBaseUrl(PRESETS[i].url);
    setResult(null);
  };

  const resetForm = () => {
    setAdding(false);
    choosePreset(0);
    setApiKey("");
  };

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await api.testProvider({ baseUrl, apiKey: apiKey || undefined }));
    } catch (err) {
      setResult({ ok: false, model_count: 0, sample: [], error: String(err) });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const created = await api.addCustomProvider({
        name,
        baseUrl,
        apiKey: apiKey || undefined,
      });
      toast.success(`${created.name} added — pick one of its models in the chat`);
      resetForm();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (p: CustomProvider) => {
    try {
      await api.deleteCustomProvider(p.id);
      // don't leave the chat pointing at a provider that no longer exists
      if (activeProvider === p.id) setProvider("claude");
      toast.success(`${p.name} removed`);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const retest = async (p: CustomProvider) => {
    const r = await api
      .testProvider({ baseUrl: p.base_url, id: p.id })
      .catch((err) => ({ ok: false, model_count: 0, sample: [], error: String(err) }));
    if (r.ok) toast.success(`${p.name}: ${r.model_count} models available`);
    else toast.error(`${p.name}: ${r.error}`);
  };

  const preset = PRESETS[presetIndex];

  return (
    <section className="space-y-4">
      <div className="flex items-center gap-2">
        <Bot className="w-4 h-4 text-primary" />
        <h2 className="text-sm font-semibold text-foreground">AI Providers</h2>
        {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
      </div>
      <Separator />

      {/* built-in providers */}
      <div className="space-y-2">
        {builtIns.map((p) => (
          <div key={p.id} className="rounded-lg border border-border p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {p.badge === "local" ? (
                  <HardDrive className="w-3.5 h-3.5 text-muted-foreground" />
                ) : (
                  <Cloud className="w-3.5 h-3.5 text-muted-foreground" />
                )}
                <span className="text-sm font-medium">{p.label}</span>
              </div>
              <span
                className={cn(
                  "text-[10px] px-1.5 py-0.5 rounded",
                  p.available
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {p.available ? "Ready" : "Not set up"}
              </span>
            </div>
            {!p.available && p.reason && (
              <p className="text-xs text-muted-foreground">{p.reason}</p>
            )}
            {(p.id === "claude" || p.id === "codex") && <ProgramUpdateRow id={p.id} />}
            {p.id === "ollama" && (
              <div className="space-y-1">
                <label className="text-xs text-muted-foreground">Ollama URL</label>
                <input
                  className={inputClass}
                  value={ollamaUrl}
                  onChange={(e) => setOllamaUrl(e.target.value)}
                  onBlur={refresh}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      {/* user-added endpoints */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-foreground">Your providers</p>
        {custom.length === 0 && !adding && (
          <p className="text-xs text-muted-foreground">
            Connect OpenRouter, OpenAI, Gemini, Groq, LM Studio or any other
            OpenAI-compatible service to use its models here.
          </p>
        )}
        {custom.map((p) => (
          <div
            key={p.id}
            className="flex items-center gap-3 rounded-lg border border-border p-3"
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium truncate">{p.name}</p>
              <p className="text-[11px] text-muted-foreground truncate">
                {p.base_url} · {p.badge === "local" ? "local" : "cloud"}
                {p.has_key ? " · key saved" : ""}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => retest(p)}>
              Test
            </Button>
            <button
              title={`Remove ${p.name}`}
              onClick={() => remove(p)}
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}

        {!adding ? (
          <Button size="sm" variant="outline" className="gap-2" onClick={() => setAdding(true)}>
            <Plus className="w-3.5 h-3.5" />
            Add provider
          </Button>
        ) : (
          <div className="rounded-lg border border-border p-3 space-y-3">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Service</label>
              <select
                className={inputClass}
                value={presetIndex}
                onChange={(e) => choosePreset(Number(e.target.value))}
              >
                {PRESETS.map((p, i) => (
                  <option key={p.label} value={i}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Name</label>
              <input
                className={inputClass}
                value={name}
                placeholder="e.g. My OpenRouter"
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Base URL</label>
              <input
                className={inputClass}
                value={baseUrl}
                placeholder="https://…/v1"
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  setResult(null);
                }}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">
                API key{preset.needsKey ? "" : " (optional)"}
              </label>
              <input
                type="password"
                autoComplete="off"
                className={inputClass}
                value={apiKey}
                placeholder={preset.needsKey ? "Paste your key" : "Leave blank if not needed"}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setResult(null);
                }}
              />
              <p className="text-[11px] text-muted-foreground">
                Stored encrypted in your system keychain. It never leaves this
                computer except to reach the provider.
              </p>
            </div>

            {result && <TestBadge result={result} />}

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={resetForm}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!baseUrl || testing}
                onClick={test}
              >
                {testing ? "Testing..." : "Test connection"}
              </Button>
              <Button
                size="sm"
                disabled={!name.trim() || !baseUrl || saving || (preset.needsKey && !apiKey)}
                onClick={save}
              >
                {saving ? "Saving..." : "Save"}
              </Button>
            </div>
          </div>
        )}
      </div>

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Cloud providers send the files a model reads to that company. Models
        from your own providers can only read ticked files, through
        OpenBook&apos;s read-only search tools.
      </p>
    </section>
  );
}
