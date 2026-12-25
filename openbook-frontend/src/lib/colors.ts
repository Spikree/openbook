/** "H S% L%" (a CSS custom property) → "#rrggbb". */
export function hslVarToHex(value: string): string | null {
  const m = value.trim().match(/^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/);
  if (!m) return null;
  const h = Number(m[1]) / 360;
  const s = Number(m[2]) / 100;
  const l = Number(m[3]) / 100;
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  let r = l, g = l, b = l;
  if (s !== 0) {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue(p, q, h + 1 / 3);
    g = hue(p, q, h);
    b = hue(p, q, h - 1 / 3);
  }
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

/** How bright a "#rrggbb" colour looks, 0 to 1, as WCAG defines it. */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Colours that are easy to tell apart, starting from the theme's own. All are
 * equally bright, at a level where the theme's text reads on them (4.5:1) and
 * they stand out from the panel behind (about 3:1).
 *
 * Mermaid draws the events of a timeline 1.2 times brighter than it is told
 * to, so for those the dark-mode colours start out darker.
 */
export function distinctColors(
  hue: number,
  count: number,
  dark: boolean,
  forTimeline = false,
): string[] {
  const target = !dark ? 0.3 : forTimeline ? 0.088 : 0.137;
  return Array.from({ length: count }, (_, i) => {
    // the golden angle keeps neighbours far apart, however many there are
    const h = (hue + i * 137.5) % 360;
    let low = 0;
    let high = 100;
    let color = "";
    for (let step = 0; step < 12; step++) {
      const l = (low + high) / 2;
      color = hslVarToHex(`${h} 45% ${l}%`)!;
      if (luminance(color) > target) high = l;
      else low = l;
    }
    return color;
  });
}
