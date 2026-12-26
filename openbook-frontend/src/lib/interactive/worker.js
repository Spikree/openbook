/*
  What the AI's code can call: explore() or steps(), once. This runs in a
  worker inside a sealed frame (see runner.ts), ahead of the AI's code. It only
  works things out; the app does all the drawing, from the plain data sent back.
*/
(() => {
  const MAX_STEPS = 400;
  const MAX_CELLS = 60;
  const GRAPH_POINTS = 81;

  let kind = null;
  let spec = null;
  const define = (name) => (given) => {
    if (spec) throw new Error("Only one explore() or steps() is allowed");
    kind = name;
    spec = given;
  };
  self.explore = define("explore");
  self.steps = define("steps");

  const number = (n) =>
    Number.isInteger(n) || !Number.isFinite(n) ? String(n) : String(Number(n.toPrecision(6)));
  /** A value the way code would write it. */
  const write = (value) => {
    if (typeof value === "number") return number(value);
    if (typeof value === "string") return JSON.stringify(value);
    if (value === undefined || value === null) return "none";
    if (typeof value !== "object") return String(value);
    if (value instanceof Set) return `{${[...value].map(write).join(", ")}}`;
    if (value instanceof Map) value = Object.fromEntries(value);
    if (Array.isArray(value)) return `[${value.map(write).join(", ")}]`;
    return `{${Object.entries(value).map(([k, v]) => `${k}: ${write(v)}`).join(", ")}}`;
  };
  const cells = (list) => Array.from(list).slice(0, MAX_CELLS).map(write);

  /** The line of code a step is on, given as its number or part of its text. */
  function findLine(code, at) {
    const lines = code.split("\n");
    if (typeof at === "number") return Math.min(Math.max(at, 1), lines.length) - 1;
    const text = String(at).trim();
    const tests = [
      (line) => line.trim() === text,
      (line) => line.trim().startsWith(text),
      (line) => line.includes(text),
    ];
    for (const test of tests) {
      const i = lines.findIndex(test);
      if (i >= 0) return i;
    }
    return -1;
  }

  const enough = new Error("enough steps");

  function runSteps(values) {
    // a step may name its line with {{n}} in it, or with the value filled in
    const template = String(spec.code ?? "");
    const filled = template.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, key) =>
      key in values
        ? Array.isArray(values[key]) ? values[key].join(", ") : String(values[key])
        : all,
    );
    const taken = [];
    const output = [];
    const step = (at, vars, note, mark) => {
      if (taken.length >= MAX_STEPS) throw enough;
      const line = findLine(template, at);
      taken.push({
        line: line >= 0 ? line : findLine(filled, at),
        vars: Object.entries(vars ?? {}).map(([name, value]) =>
          Array.isArray(value) ? { name, cells: cells(value) } : { name, text: write(value) },
        ),
        note: note === undefined ? "" : String(note),
        mark: [mark ?? []].flat(),
        printed: output.length,
      });
    };
    const print = (...said) => {
      output.push(said.map((s) => (typeof s === "string" ? s : write(s))).join(" "));
      // printed after its step was taken: it still belongs to that step
      if (taken.length) taken[taken.length - 1].printed = output.length;
    };
    let result;
    let cut = false;
    try {
      result = spec.run(values, step, print);
    } catch (err) {
      if (err !== enough) throw err;
      cut = true;
    }
    return {
      steps: taken,
      output,
      result: result === undefined ? null : write(result),
      cut,
    };
  }

  function runExplore(values) {
    const items = [];
    const view = {
      number: (label, value, unit) => items.push({ type: "number", label, value, unit }),
      bar: (label, value, max, unit) => items.push({ type: "bar", label, value, max, unit }),
      text: (text) => items.push({ type: "text", text }),
      flow: (parts) => items.push({ type: "flow", parts }),
      list: (label, list, mark) =>
        items.push({ type: "list", label, cells: cells(list), mark: [mark ?? []].flat() }),
      graph: ({ from, to, y, at, xLabel, yLabel }) => {
        const points = Array.from({ length: GRAPH_POINTS }, (_, i) => {
          const x = from + ((to - from) * i) / (GRAPH_POINTS - 1);
          return [x, y(x)];
        });
        items.push({
          type: "graph",
          points,
          at: at === undefined ? null : [at, y(at)],
          xLabel,
          yLabel,
        });
      },
    };
    spec.show(values, view);
    return { items };
  }

  // JSON leaves only plain data, and turns NaN and Infinity into null
  const send = (message) => self.postMessage(JSON.stringify(message));

  self.onmessage = ({ data }) => {
    const { id, values } = data;
    try {
      const run = kind === "steps" ? runSteps : runExplore;
      send({ id, result: run(structuredClone(values)) });
    } catch (err) {
      send({ id, error: String(err?.message ?? err) });
    }
  };
  // after the AI's code below has had its turn
  setTimeout(() => {
    if (!spec) return send({ error: "It did not call explore() or steps()" });
    const { title, inputs, code } = spec;
    send({ spec: { kind, title, inputs, code } });
  });
})();
