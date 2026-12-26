import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

import { ticks } from "../../openbook-frontend/src/lib/interactive/format.js";
import {
  readResult,
  readSpec,
  type Spec,
  type Values,
} from "../../openbook-frontend/src/lib/interactive/read.js";
import { visualsPolicy } from "../main/services/prompts.js";

const kit = readFileSync("openbook-frontend/src/lib/interactive/worker.js", "utf8");

/** Runs some code the way the app does, less the frame around it. */
function start(source: string) {
  const sent: Record<string, unknown>[] = [];
  const worker = createContext({
    postMessage: (m: string) => sent.push(JSON.parse(m)),
    setTimeout: (f: () => void) => f(),
    structuredClone,
  });
  runInContext("self = globalThis", worker);
  // the kit announces the spec from a timer, which here has to come last
  runInContext(kit.replace("setTimeout(() => {", "self.begin = (() => {"), worker);
  runInContext(source, worker);
  runInContext("self.begin()", worker);
  const first = sent.pop()!;
  const spec = first.spec ? readSpec(first.spec) : null;
  return {
    error: first.error,
    spec: spec as Spec,
    run(values?: Values) {
      const given = values ?? Object.fromEntries(spec!.inputs.map((i) => [i.key, i.value]));
      worker.message = { data: { id: 1, values: given } };
      runInContext("self.onmessage(message)", worker);
      const { result, error } = sent.pop()!;
      return error ? { error } : readResult(spec!.kind, result);
    },
  };
}

/** The examples the AI is given, which it will copy. */
const examples = [
  ...visualsPolicy({ diagrams: false, interactive: true }).matchAll(
    /```interactive\n([\s\S]*?)```/g,
  ),
].map((m) => m[1]);

test("the code example the AI is given works, and follows its inputs", () => {
  const { spec, run } = start(examples[0]);
  assert.equal(spec.kind, "steps");
  assert.deepEqual(spec.inputs.map((i) => i.type), ["list", "number"]);
  const first = run();
  assert.ok("kind" in first && first.kind === "steps");
  assert.equal(first.result, "13");
  assert.deepEqual(first.output, ["13"]);
  assert.deepEqual(first.steps.map((s) => s.line), [1, 2, 3, 2, 3, 2, 3, 4]);
  assert.deepEqual(first.steps[3].mark, [1]);
  assert.deepEqual(first.steps[0].vars[0], { name: "nums", cells: ["4", "7", "2"], text: "" });
  assert.equal(first.steps.at(-2)!.printed, 1);

  const next = run({ nums: [1], start: 5 });
  assert.ok("kind" in next && next.kind === "steps");
  assert.equal(next.result, "6");
  assert.equal(next.steps.length, 4);
});

test("the other example works too", () => {
  const { spec, run } = start(examples[1]);
  assert.equal(examples.length, 2);
  assert.deepEqual(spec.inputs.map((i) => i.type), ["number", "choice"]);
  const result = run();
  assert.ok("kind" in result && result.kind === "explore");
  assert.deepEqual(result.items.map((i) => i.type), ["flow", "number", "graph", "text"]);
  const graph = result.items[2];
  assert.ok(graph.type === "graph" && graph.points.length === 81);
  assert.deepEqual(graph.at, [30, 30 * 0.3 + 900 * 0.015]);
});

test("a run that goes on and on is cut short", () => {
  const { run } = start(
    'steps({ inputs: {}, code: "while True:", run(v, step) { for (;;) step(1, {}) } })',
  );
  const result = run();
  assert.ok("kind" in result && result.kind === "steps");
  assert.equal(result.steps.length, 400);
  assert.equal(result.cut, true);
});

test("code that does not work says so", () => {
  assert.match(String(start("1 + 1").error), /did not call/);
  const { run } = start("explore({ inputs: {}, show() { missing() } })");
  assert.match(String((run() as { error: string }).error), /missing/);
});

test("nonsense from the code cannot reach the screen", () => {
  assert.deepEqual(readSpec(null), { kind: "explore", title: "", inputs: [], code: "" });
  const spec = readSpec({
    title: { toString: "x" },
    inputs: {
      a: { value: 5, min: 9, max: 1, step: -3 },
      b: { value: "z", options: ["x", "y"] },
      c: { value: { deep: 1 } },
      d: null,
      e: { value: [1, "two", NaN, 3] },
    },
  });
  assert.equal(spec.title, "");
  assert.deepEqual(spec.inputs.map((i) => [i.key, i.value]), [["a", 5], ["b", "x"], ["e", [1, 3]]]);
  const [a] = spec.inputs;
  assert.ok(a.type === "number" && a.min <= 5 && a.max >= 5 && a.step > 0);

  assert.deepEqual(readResult("explore", { items: [null, { type: "script" }, { type: "graph", points: [[1, null]] }] }), {
    kind: "explore",
    items: [],
  });
  const steps = readResult("steps", { steps: [{ line: "x", vars: [{ name: {}, cells: 5 }] }], output: 3 });
  assert.ok(steps.kind === "steps");
  assert.deepEqual(steps.steps[0], {
    line: -1,
    note: "",
    printed: 0,
    mark: [],
    vars: [{ name: "", cells: null, text: "" }],
  });
});

test("graph axes are marked with round numbers", () => {
  assert.deepEqual(ticks(0, 100, 4), [0, 50, 100]);
  assert.deepEqual(ticks(-1, 1, 4), [-1, -0.5, 0, 0.5, 1]);
  assert.deepEqual(ticks(3, 3, 4), [3]);
});
