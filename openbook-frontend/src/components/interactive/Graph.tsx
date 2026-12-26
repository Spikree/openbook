import { useEffect, useRef, useState } from "react";
import { amount, ticks } from "@/lib/interactive/format";
import type { Item } from "@/lib/interactive/read";

type GraphItem = Extract<Item, { type: "graph" }>;
type Point = [number, number];

/** In the current text size, so the axes grow with it. */
const EM = { height: 15, left: 3.4, right: 0.8, top: 1.4, bottom: 1.8 };

/**
 * One curve, with a dot at the value picked. When a change moves the curve,
 * the old one stays behind it as a dashed line.
 */
export function Graph({ graph, before }: { graph: GraphItem; before: GraphItem | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [{ width, em }, setSize] = useState({ width: 0, em: 12 });
  const [hovered, setHovered] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current!;
    const resized = new ResizeObserver(() =>
      setSize({ width: el.clientWidth, em: parseFloat(getComputedStyle(el).fontSize) }),
    );
    resized.observe(el);
    return () => resized.disconnect();
  }, []);

  const old =
    before && JSON.stringify(before.points) !== JSON.stringify(graph.points)
      ? before.points
      : null;
  const all = [...graph.points, ...(old ?? [])];
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  // from zero, unless the curve goes below it
  const low = Math.min(0, ...ys);
  const high = Math.max(0, ...ys);
  const yTicks = ticks(low, high === low ? low + 1 : high, 4);
  const yStep = yTicks[1] - yTicks[0] || 1;
  const y0 = Math.min(low, yTicks[0]);
  const y1 = Math.max(high, y0 + yStep);

  const height = EM.height * em;
  const left = EM.left * em;
  const right = width - EM.right * em;
  const top = EM.top * em;
  const bottom = height - EM.bottom * em;
  const px = (x: number) => left + ((x - x0) / (x1 - x0 || 1)) * (right - left);
  const py = (y: number) => bottom - ((y - y0) / (y1 - y0)) * (bottom - top);
  const path = (points: Point[]) =>
    points.map(([x, y], i) => `${i ? "L" : "M"}${px(x).toFixed(1)} ${py(y).toFixed(1)}`).join("");

  const pick = (e: React.PointerEvent) => {
    const at = e.clientX - box.current!.getBoundingClientRect().left;
    let nearest = 0;
    graph.points.forEach(([x], i) => {
      if (Math.abs(px(x) - at) < Math.abs(px(graph.points[nearest][0]) - at)) nearest = i;
    });
    setHovered(nearest);
  };
  const point = hovered === null ? graph.at : (graph.points[hovered] ?? null);
  const value = point && `${amount(point[0])}, ${amount(point[1])}`;

  return (
    <figure className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-xs text-muted-foreground">
        <figcaption>{graph.yLabel}</figcaption>
        {old && (
          <span className="flex items-center gap-3">
            <Key label="Now" />
            <Key label="Before" dashed />
          </span>
        )}
      </div>
      <div ref={box} className="text-xs" style={{ height }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`Graph of ${graph.yLabel || "the result"} by ${graph.xLabel || "value"}, from ${amount(x0)} to ${amount(x1)}.${
              graph.at ? ` Now at ${amount(graph.at[0])}, ${amount(graph.at[1])}.` : ""
            }`}
            onPointerMove={pick}
            onPointerLeave={() => setHovered(null)}
            className="block overflow-visible"
          >
            {yTicks.map((y) => (
              <g key={y}>
                <line x1={left} x2={right} y1={py(y)} y2={py(y)} className="stroke-border" />
                <text
                  x={left - em * 0.5}
                  y={py(y)}
                  dy="0.35em"
                  textAnchor="end"
                  className="fill-muted-foreground tabular-nums"
                >
                  {amount(y)}
                </text>
              </g>
            ))}
            {ticks(x0, x1, Math.max(2, Math.floor((right - left) / (em * 6)))).map((x) => (
              <text
                key={x}
                x={px(x)}
                y={bottom + em * 1.4}
                textAnchor="middle"
                className="fill-muted-foreground tabular-nums"
              >
                {amount(x)}
              </text>
            ))}
            {old && (
              <path
                d={path(old)}
                fill="none"
                strokeWidth={2}
                strokeDasharray="5 4"
                className="stroke-muted-foreground"
              />
            )}
            <path
              d={path(graph.points)}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              className="stroke-primary"
            />
            {point && (
              <g>
                <line
                  x1={px(point[0])}
                  x2={px(point[0])}
                  y1={py(point[1])}
                  y2={bottom}
                  strokeDasharray="2 3"
                  className="stroke-muted-foreground"
                />
                <circle
                  cx={px(point[0])}
                  cy={py(point[1])}
                  r={6}
                  strokeWidth={2}
                  className="fill-primary stroke-card"
                />
                <text
                  x={Math.min(Math.max(px(point[0]), left + em * 3), right - em * 3)}
                  y={py(point[1]) - em}
                  textAnchor="middle"
                  strokeWidth={4}
                  paintOrder="stroke"
                  strokeLinejoin="round"
                  className="fill-foreground stroke-card font-semibold tabular-nums"
                >
                  {value}
                </text>
              </g>
            )}
          </svg>
        )}
      </div>
      {graph.xLabel && (
        <p className="text-center text-xs text-muted-foreground">{graph.xLabel}</p>
      )}
    </figure>
  );
}

const Key = ({ label, dashed = false }: { label: string; dashed?: boolean }) => (
  <span className="flex items-center gap-1.5">
    <svg width={18} height={4} aria-hidden>
      <line
        x1={0}
        x2={18}
        y1={2}
        y2={2}
        strokeWidth={2}
        strokeDasharray={dashed ? "5 4" : undefined}
        className={dashed ? "stroke-muted-foreground" : "stroke-primary"}
      />
    </svg>
    {label}
  </span>
);
