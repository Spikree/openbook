import { useId, useState } from "react";
import { Input as TextBox } from "@/components/ui/input";
import { Switch } from "@/components/settings/SettingsUI";
import { MAX_LIST, MAX_WORDS, type Input, type Value } from "@/lib/interactive/read";
import { amount } from "@/lib/interactive/format";

/** The things a student can change. */
export function Inputs({
  inputs,
  values,
  onChange,
}: {
  inputs: Input[];
  values: Record<string, Value>;
  onChange: (key: string, value: Value) => void;
}) {
  return (
    <div className="grid gap-x-6 gap-y-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
      {inputs.map((input) => (
        <Field
          key={input.key}
          input={input}
          value={values[input.key] ?? input.value}
          onChange={(value) => onChange(input.key, value)}
        />
      ))}
    </div>
  );
}

function Field({
  input,
  value,
  onChange,
}: {
  input: Input;
  value: Value;
  onChange: (value: Value) => void;
}) {
  const id = useId();
  if (input.type === "switch") {
    return (
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium">{input.label}</span>
        <Switch label={input.label} checked={value === true} onChange={() => onChange(!value)} />
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="font-medium">
          {input.label}
        </label>
        {input.type === "number" && (
          <output htmlFor={id} className="font-semibold tabular-nums">
            {amount(Number(value), input.unit)}
          </output>
        )}
      </div>
      {input.type === "number" && (
        <input
          id={id}
          type="range"
          min={input.min}
          max={input.max}
          step={input.step}
          value={Number(value)}
          aria-valuetext={amount(Number(value), input.unit)}
          onChange={(e) => onChange(Number(e.target.value))}
          className="block w-full accent-primary"
        />
      )}
      {input.type === "choice" && (
        <select
          id={id}
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-full rounded-md border border-border bg-background px-2 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {input.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      )}
      {input.type === "text" && (
        <TextBox
          id={id}
          value={String(value)}
          maxLength={MAX_WORDS}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {input.type === "list" && (
        <ListBox id={id} value={value as number[]} onChange={onChange} />
      )}
    </div>
  );
}

const asText = (list: number[]) => list.join(", ");
const asList = (text: string) =>
  (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number).slice(0, MAX_LIST);

/** Numbers with commas between. Keeps what is typed until it is a new list. */
function ListBox({
  id,
  value,
  onChange,
}: {
  id: string;
  value: number[];
  onChange: (value: number[]) => void;
}) {
  const [typed, setTyped] = useState(asText(value));
  // changed from outside, by Reset
  const shown = asText(asList(typed)) === asText(value) ? typed : asText(value);
  return (
    <TextBox
      id={id}
      value={shown}
      inputMode="numeric"
      onChange={(e) => {
        setTyped(e.target.value);
        const next = asList(e.target.value);
        if (asText(next) !== asText(value)) onChange(next);
      }}
    />
  );
}
