import assert from "node:assert/strict";
import { test } from "node:test";

import { distinctColors, luminance } from "../../openbook-frontend/src/lib/colors.js";
import {
  turned,
  withoutColours,
  withQuotedLabels,
} from "../../openbook-frontend/src/lib/diagramSource.js";

test("labels with brackets or quotes inside are quoted", () => {
  const cases = [
    ["A[Light (energy)] --> B", 'A["Light (energy)"] --> B'],
    ["A(Light (energy)) --> B{Is it (hot)?}", 'A("Light (energy)") --> B{"Is it (hot)?"}'],
    ["A -->|yes (often)| B[a; b]", 'A -->|"yes (often)"| B["a; b"]'],
    ['A["the "big" one"] --> B', 'A["the #quot;big#quot; one"] --> B'],
  ];
  for (const [before, after] of cases) {
    assert.equal(withQuotedLabels(`flowchart TD\n  ${before}`), `flowchart TD\n  ${after}`);
  }
});

test("other shapes, groups and diagram types are left alone", () => {
  for (const text of [
    "flowchart TD\n  A((Cell)) --> B[(Store)]\n  C{{Six}} --> D([Round])",
    "flowchart TD\n  subgraph one [Group (a)]\n  end",
    "timeline\n  1914 : War (first)",
  ]) {
    assert.equal(withQuotedLabels(text), null);
  }
});

test("colours chosen by the AI are dropped, words are kept", () => {
  assert.equal(
    withoutColours("flowchart TD\n  A --> B\n  style A fill:#fff\n  classDef x color:#fff"),
    "flowchart TD\n  A --> B\n\n",
  );
  const mindmap = "mindmap\n  root((Writing))\n    style guides";
  assert.equal(withoutColours(mindmap), mindmap);
});

test("wide timelines and flowcharts can be turned, nothing else", () => {
  assert.equal(turned("timeline\n  1914 : War"), "timeline TD\n  1914 : War");
  assert.equal(turned("flowchart TD\n  A --> B"), "flowchart LR\n  A --> B");
  // Mermaid turns these itself
  assert.equal(turned("flowchart LR\n  A --> B"), null);
  assert.equal(turned("timeline LR\n  1914 : War"), null);
  assert.equal(turned("mindmap\n  timeline of war"), null);
});

test("text can be read on every diagram colour, whatever the theme's hue", () => {
  const contrast = (a: number, b: number) =>
    (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  // the darkest light-mode text and lightest dark-mode text the themes use
  const looks = [
    { dark: false, text: "#1d202b", panel: "#ffffff" },
    { dark: true, text: "#e7eaee", panel: "#1a1d29" },
    { dark: true, text: "#ffffff", panel: "#0d0d0d" },
  ];
  for (const { dark, text, panel } of looks) {
    for (let hue = 0; hue < 360; hue += 15) {
      const colors = distinctColors(hue, 12, dark);
      assert.equal(new Set(colors).size, 12);
      for (const color of colors) {
        const y = luminance(color);
        assert.ok(contrast(luminance(text), y) >= 4.5, `${text} on ${color}`);
        assert.ok(contrast(luminance(panel), y) >= 2.8, `${color} on ${panel}`);
      }
    }
  }
});

test("timeline events can still be read after Mermaid brightens them", () => {
  const brighter = (hex: string) =>
    `#${[1, 3, 5]
      .map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * 1.2)))
      .map((c) => c.toString(16).padStart(2, "0"))
      .join("")}`;
  for (let hue = 0; hue < 360; hue += 15) {
    for (const color of distinctColors(hue, 12, true, true)) {
      const ratio = (luminance("#e7eaee") + 0.05) / (luminance(brighter(color)) + 0.05);
      assert.ok(ratio >= 4.5, `${ratio} on ${color}`);
    }
  }
});
