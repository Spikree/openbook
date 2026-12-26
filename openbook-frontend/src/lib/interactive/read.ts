/**
 * What an interactive explanation sends back. It is made by code an AI wrote,
 * so nothing about it is assumed: these turn it into something safe to draw.
 */

export type Value = number | string | boolean | number[];
export type Values = Record<string, Value>;

export type Input = { key: string; label: string } & (
  | { type: "number"; value: number; min: number; max: number; step: number; unit: string }
  | { type: "choice"; value: string; options: string[] }
  | { type: "switch"; value: boolean }
  | { type: "list"; value: number[] }
  | { type: "text"; value: string }
);

export interface Spec {
  kind: "explore" | "steps";
  title: string;
  inputs: Input[];
  /** for steps; {{key}} stands for the value of that input */
  code: string;
}

export interface Variable {
  name: string;
  /** a list, one per box */
  cells: string[] | null;
  text: string;
}

export interface Step {
  /** counted from 0; -1 when it is not known */
  line: number;
  vars: Variable[];
  note: string;
  /** which boxes of a list this step is about */
  mark: number[];
  /** how many lines had been printed by the end of it */
  printed: number;
}

export type Item =
  | { type: "number"; label: string; value: number | string; unit: string }
  | { type: "bar"; label: string; value: number; max: number; unit: string }
  | { type: "text"; text: string }
  | { type: "flow"; parts: { label: string; value: number | string }[] }
  | { type: "list"; label: string; cells: string[]; mark: number[] }
  | {
      type: "graph";
      points: [number, number][];
      at: [number, number] | null;
      xLabel: string;
      yLabel: string;
    };

export type Result =
  | { kind: "steps"; steps: Step[]; output: string[]; result: string | null; cut: boolean }
  | { kind: "explore"; items: Item[] };

const MAX_TEXT = 600;
const MAX_CODE = 6000;

type Loose = Record<string, unknown>;
const object = (v: unknown): Loose =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Loose) : {};
const list = (v: unknown, max: number): unknown[] =>
  Array.isArray(v) ? v.slice(0, max) : [];
const text = (v: unknown, max = MAX_TEXT) =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean"
    ? String(v).slice(0, max)
    : "";
const isNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const number = (v: unknown, otherwise: number) => (isNumber(v) ? v : otherwise);
const numbers = (v: unknown, max: number) => list(v, max).filter(isNumber);
/** A number worth comparing with the last one, or whatever words were given. */
const amount = (v: unknown) => (isNumber(v) ? v : text(v, 60));

/** The most numbers a student can put in a list. */
export const MAX_LIST = 12;
export const MAX_WORDS = 40;

function readInput(key: string, raw: unknown): Input | null {
  const given = object(raw);
  const { value } = given;
  const label = text(given.label, 60) || key;
  const options = list(given.options, 12).map((o) => text(o, 40)).filter(Boolean);
  if (options.length) {
    const chosen = text(value, 40);
    return { key, label, type: "choice", options, value: options.includes(chosen) ? chosen : options[0] };
  }
  if (typeof value === "boolean") return { key, label, type: "switch", value };
  if (Array.isArray(value)) return { key, label, type: "list", value: numbers(value, MAX_LIST) };
  if (typeof value === "string") {
    return { key, label, type: "text", value: value.slice(0, MAX_WORDS) };
  }
  if (!isNumber(value)) return null;
  const min = Math.min(number(given.min, Math.min(0, value)), value);
  const max = Math.max(number(given.max, Math.max(10, value * 2)), value, min + 1);
  const whole = [min, max, value].every(Number.isInteger);
  const step = number(given.step, whole && max - min >= 5 ? 1 : (max - min) / 100);
  return {
    key,
    label,
    type: "number",
    value,
    min,
    max,
    step: step > 0 ? step : 1,
    unit: text(given.unit, 12),
  };
}

export function readSpec(raw: unknown): Spec {
  const given = object(raw);
  return {
    kind: given.kind === "steps" ? "steps" : "explore",
    title: text(given.title, 120),
    inputs: Object.entries(object(given.inputs))
      .slice(0, 6)
      .map(([key, input]) => readInput(key, input))
      .filter((i) => i !== null),
    code: text(given.code, MAX_CODE).replace(/^\n+|\s+$/g, ""),
  };
}

function readItem(raw: unknown): Item | null {
  const given = object(raw);
  const label = text(given.label, 80);
  const unit = text(given.unit, 12);
  switch (given.type) {
    case "number":
      return { type: "number", label, value: amount(given.value), unit };
    case "bar": {
      const value = number(given.value, 0);
      return { type: "bar", label, value, max: Math.max(number(given.max, 100), 1e-9), unit };
    }
    case "text":
      return text(given.text) ? { type: "text", text: text(given.text) } : null;
    case "flow": {
      const parts = list(given.parts, 8)
        .map(object)
        .map((p) => ({ label: text(p.label, 60), value: amount(p.value) }))
        .filter((p) => p.label);
      return parts.length ? { type: "flow", parts } : null;
    }
    case "list":
      return { type: "list", label, ...readCells(given.cells, given.mark) };
    case "graph": {
      const pair = (p: unknown): [number, number] | null =>
        Array.isArray(p) && isNumber(p[0]) && isNumber(p[1]) ? [p[0], p[1]] : null;
      const points = list(given.points, 200).map(pair).filter((p) => p !== null);
      if (points.length < 2) return null;
      return {
        type: "graph",
        points,
        at: pair(given.at),
        xLabel: text(given.xLabel, 60),
        yLabel: text(given.yLabel, 60),
      };
    }
    default:
      return null;
  }
}

const readCells = (cells: unknown, mark: unknown) => ({
  cells: list(cells, 60).map((c) => text(c, 40)),
  mark: numbers(mark, 60),
});

export function readResult(kind: Spec["kind"], raw: unknown): Result {
  const given = object(raw);
  if (kind === "explore") {
    return {
      kind,
      items: list(given.items, 20).map(readItem).filter((i) => i !== null),
    };
  }
  const steps = list(given.steps, 400)
    .map(object)
    .map((s) => ({
      line: number(s.line, -1),
      note: text(s.note),
      printed: number(s.printed, 0),
      mark: numbers(s.mark, 60),
      vars: list(s.vars, 12)
        .map(object)
        .map((v) => ({
          name: text(v.name, 40),
          cells: Array.isArray(v.cells) ? readCells(v.cells, []).cells : null,
          text: text(v.text, 200),
        })),
    }));
  return {
    kind,
    steps,
    output: list(given.output, 400).map((line) => text(line)),
    result: typeof given.result === "string" ? text(given.result, 200) : null,
    cut: given.cut === true,
  };
}
