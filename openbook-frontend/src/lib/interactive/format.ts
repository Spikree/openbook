/** A number as a student would write it, with its unit. */
export function amount(value: number | string, unit = ""): string {
  if (typeof value === "string") return unit ? `${value} ${unit}` : value;
  const text = value.toLocaleString("en", { maximumSignificantDigits: 4 });
  if (!unit) return text;
  return /^[%°]/.test(unit) ? `${text}${unit}` : `${text} ${unit}`;
}

/** Round numbers to mark along an axis. */
export function ticks(from: number, to: number, about: number): number[] {
  const rough = (to - from) / about;
  if (!(rough > 0)) return [from];
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = size * ([1, 2, 5].find((n) => n * size >= rough) ?? 10);
  const marks: number[] = [];
  for (let i = Math.ceil(from / step - 1e-9); i * step <= to + step * 1e-9; i++) {
    marks.push(Number((i * step).toPrecision(10)));
  }
  return marks;
}
