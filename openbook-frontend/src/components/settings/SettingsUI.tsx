import { cn } from "@/lib/utils";

/** A titled box of settings, with a line between each one. */
export function SettingsGroup({
  title,
  aside,
  children,
}: {
  title: string;
  /** small extra next to the title, such as a loading spinner */
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2 px-1">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {aside}
      </div>
      <div className="rounded-xl border border-border divide-y divide-border">
        {children}
      </div>
    </section>
  );
}

/** One setting: what it does on the left, its control on the right. */
export function SettingRow({
  title,
  description,
  below,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  /** put the control under the text, for ones too wide to sit beside it */
  below?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "p-4",
        below ? "space-y-3" : "flex items-center justify-between gap-6",
      )}
    >
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{title}</p>
        {description && (
          <p className="text-xs text-muted-foreground mt-1">{description}</p>
        )}
      </div>
      {children}
    </div>
  );
}

export function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={cn(
        "relative w-10 h-5 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
        checked ? "bg-primary" : "bg-muted-foreground/40",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-background transition-transform",
          checked && "translate-x-5",
        )}
      />
    </button>
  );
}

/** Sized in px: the font size slider would otherwise move while dragged. */
export function Slider({
  label,
  value,
  display,
  ...range
}: {
  label: string;
  value: number;
  /** the value as shown, e.g. "16px" */
  display: string;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  const { onChange, ...limits } = range;
  return (
    <div className="flex items-center gap-3 shrink-0">
      <input
        type="range"
        aria-label={label}
        aria-valuetext={display}
        value={value}
        {...limits}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-[180px] accent-primary"
      />
      <span className="w-[56px] text-right text-xs text-muted-foreground tabular-nums">
        {display}
      </span>
    </div>
  );
}
