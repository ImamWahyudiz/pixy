/**
 * Pure-TS Color Math:
 * - HEX / RGB / HSL / OKLCH parsing & formatting
 * - Bjorn Ottosson Oklab / OKLCH exact matrices + CSS Color 4 chroma gamut mapping
 * - W3C WCAG 2.1 relative luminance & contrast ratio (AA / AAA)
 * - Binary-search OKLCH lightness auto-fix & 50-950 palette ramp
 */

export interface RgbaColor {
  r: number; // 0..1
  g: number; // 0..1
  b: number; // 0..1
  a: number; // 0..1
}

export interface OklchColor {
  l: number; // 0..1
  c: number; // >= 0
  h: number; // 0..360
  a: number; // 0..1
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function srgbToOklab(rgb: RgbaColor): { l: number; a: number; b: number; alpha: number } {
  const lr = srgbToLinear(rgb.r);
  const lg = srgbToLinear(rgb.g);
  const lb = srgbToLinear(rgb.b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    alpha: rgb.a,
  };
}

function oklabToLinearSrgb(l: number, a: number, b: number): [number, number, number] {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;

  const l3 = l_ * l_ * l_;
  const m3 = m_ * m_ * m_;
  const s3 = s_ * s_ * s_;

  return [
    +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ];
}

export function srgbToOklch(rgb: RgbaColor): OklchColor {
  const lab = srgbToOklab(rgb);
  const c = Math.hypot(lab.a, lab.b);
  let h = (Math.atan2(lab.b, lab.a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { l: lab.l, c: c < 1e-6 ? 0 : c, h: c < 1e-6 ? 0 : h, a: rgb.a };
}

export function oklchToSrgb(ok: OklchColor): RgbaColor {
  const l = clamp01(ok.l);
  const hRad = (ok.h * Math.PI) / 180;
  const cosH = Math.cos(hRad);
  const sinH = Math.sin(hRad);

  const inGamut = (c: number): [boolean, number, number, number] => {
    const [lr, lg, lb] = oklabToLinearSrgb(l, c * cosH, c * sinH);
    const eps = -1e-4;
    const max = 1 + 1e-4;
    return [lr >= eps && lr <= max && lg >= eps && lg <= max && lb >= eps && lb <= max, lr, lg, lb];
  };

  let [fits, lr, lg, lb] = inGamut(ok.c);
  if (!fits) {
    let low = 0;
    let high = ok.c;
    for (let i = 0; i < 20; i++) {
      const mid = (low + high) / 2;
      const check = inGamut(mid);
      if (check[0]) {
        low = mid;
        lr = check[1];
        lg = check[2];
        lb = check[3];
      } else {
        high = mid;
      }
    }
  }

  return {
    r: clamp01(linearToSrgb(clamp01(lr))),
    g: clamp01(linearToSrgb(clamp01(lg))),
    b: clamp01(linearToSrgb(clamp01(lb))),
    a: clamp01(ok.a),
  };
}

function hslToSrgb(h: number, s: number, l: number, a = 1): RgbaColor {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp01(s);
  const ll = clamp01(l);
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return { r: r + m, g: g + m, b: b + m, a };
}

export function srgbToHsl(rgb: RgbaColor): { h: number; s: number; l: number; a: number } {
  const max = Math.max(rgb.r, rgb.g, rgb.b);
  const min = Math.min(rgb.r, rgb.g, rgb.b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l, a: rgb.a };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rgb.r) h = (rgb.g - rgb.b) / d + (rgb.g < rgb.b ? 6 : 0);
  else if (max === rgb.g) h = (rgb.b - rgb.r) / d + 2;
  else h = (rgb.r - rgb.g) / d + 4;
  return { h: h * 60, s, l, a: rgb.a };
}

export function parseCssColor(raw: string): RgbaColor | null {
  const s = raw.trim().toLowerCase();
  if (s === 'black') return { r: 0, g: 0, b: 0, a: 1 };
  if (s === 'white') return { r: 1, g: 1, b: 1, a: 1 };
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };

  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      return {
        r: parseInt(h[0] + h[0], 16) / 255,
        g: parseInt(h[1] + h[1], 16) / 255,
        b: parseInt(h[2] + h[2], 16) / 255,
        a: h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1,
      };
    }
    return {
      r: parseInt(h.slice(0, 2), 16) / 255,
      g: parseInt(h.slice(2, 4), 16) / 255,
      b: parseInt(h.slice(4, 6), 16) / 255,
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }

  const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (rgb) {
    const alphaRaw = rgb[4];
    const a = alphaRaw ? (alphaRaw.endsWith('%') ? parseFloat(alphaRaw) / 100 : Number(alphaRaw)) : 1;
    return { r: clamp01(Number(rgb[1]) / 255), g: clamp01(Number(rgb[2]) / 255), b: clamp01(Number(rgb[3]) / 255), a: clamp01(a) };
  }

  const hsl = s.match(/^hsla?\(\s*([\d.]+)(?:deg)?[,\s]+([\d.]+)%[,\s]+([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (hsl) {
    const alphaRaw = hsl[4];
    const a = alphaRaw ? (alphaRaw.endsWith('%') ? parseFloat(alphaRaw) / 100 : Number(alphaRaw)) : 1;
    return hslToSrgb(Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100, clamp01(a));
  }

  const ok = s.match(/^oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?(?:\s*\/\s*([\d.]+%?))?\s*\)$/);
  if (ok) {
    const lVal = ok[1].endsWith('%') ? parseFloat(ok[1]) / 100 : Number(ok[1]);
    const alphaRaw = ok[4];
    const a = alphaRaw ? (alphaRaw.endsWith('%') ? parseFloat(alphaRaw) / 100 : Number(alphaRaw)) : 1;
    return oklchToSrgb({ l: lVal, c: Number(ok[2]), h: Number(ok[3]), a: clamp01(a) });
  }

  return null;
}

export function formatColorAll(rgb: RgbaColor) {
  const r255 = Math.round(clamp01(rgb.r) * 255);
  const g255 = Math.round(clamp01(rgb.g) * 255);
  const b255 = Math.round(clamp01(rgb.b) * 255);
  const hex =
    '#' +
    [r255, g255, b255].map((v) => v.toString(16).padStart(2, '0')).join('') +
    (rgb.a < 0.999 ? Math.round(clamp01(rgb.a) * 255).toString(16).padStart(2, '0') : '');

  const hsl = srgbToHsl(rgb);
  const ok = srgbToOklch(rgb);

  return {
    hex,
    rgb: rgb.a < 0.999 ? `rgba(${r255}, ${g255}, ${b255}, ${Math.round(rgb.a * 1000) / 1000})` : `rgb(${r255}, ${g255}, ${b255})`,
    hsl: `hsl(${Math.round(hsl.h)}, ${Math.round(hsl.s * 100)}%, ${Math.round(hsl.l * 100)}%)`,
    oklch: `oklch(${(Math.round(ok.l * 1000) / 1000)} ${(Math.round(ok.c * 1000) / 1000)} ${(Math.round(ok.h * 10) / 10)})`,
  };
}

export function relativeLuminance(rgb: RgbaColor): number {
  return 0.2126 * srgbToLinear(rgb.r) + 0.7152 * srgbToLinear(rgb.g) + 0.0722 * srgbToLinear(rgb.b);
}

export function wcagContrast(c1: RgbaColor, c2: RgbaColor): number {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  return Math.round(ratio * 100) / 100;
}

export function fixContrast(
  fg: RgbaColor,
  bg: RgbaColor,
  targetRatio: number
): { fixed: RgbaColor; contrast: number; changed: boolean } {
  const current = wcagContrast(fg, bg);
  if (current >= targetRatio) {
    return { fixed: fg, contrast: current, changed: false };
  }

  const ok = srgbToOklch(fg);

  const searchDir = (towardDark: boolean): { color: RgbaColor; lDiff: number; ratio: number } | null => {
    let low = towardDark ? 0 : ok.l;
    let high = towardDark ? ok.l : 1;
    let best: RgbaColor | null = null;
    let bestRatio = 0;

    // Check extreme bound first
    const extreme = oklchToSrgb({ ...ok, l: towardDark ? 0 : 1 });
    if (wcagContrast(extreme, bg) < targetRatio) return null;

    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2;
      const cand = oklchToSrgb({ ...ok, l: mid });
      const ratio = wcagContrast(cand, bg);
      if (ratio >= targetRatio) {
        best = cand;
        bestRatio = ratio;
        if (towardDark) low = mid;
        else high = mid;
      } else {
        if (towardDark) high = mid;
        else low = mid;
      }
    }

    if (!best) return null;
    const bestOk = srgbToOklch(best);
    return { color: best, lDiff: Math.abs(bestOk.l - ok.l), ratio: bestRatio };
  };

  const dark = searchDir(true);
  const light = searchDir(false);

  if (dark && light) {
    const winner = dark.lDiff <= light.lDiff ? dark : light;
    return { fixed: winner.color, contrast: winner.ratio, changed: true };
  }
  const winner = dark ?? light;
  if (winner) {
    return { fixed: winner.color, contrast: winner.ratio, changed: true };
  }

  // Fallback to pure black or white
  const black: RgbaColor = { r: 0, g: 0, b: 0, a: 1 };
  const white: RgbaColor = { r: 1, g: 1, b: 1, a: 1 };
  const cb = wcagContrast(black, bg);
  const cw = wcagContrast(white, bg);
  return cb >= cw
    ? { fixed: black, contrast: cb, changed: true }
    : { fixed: white, contrast: cw, changed: true };
}

export function generatePaletteScale(base: RgbaColor): Record<string, string> {
  const ok = srgbToOklch(base);
  const stops: { key: string; l: number; cMult: number }[] = [
    { key: '50', l: 0.97, cMult: 0.2 },
    { key: '100', l: 0.93, cMult: 0.35 },
    { key: '200', l: 0.87, cMult: 0.55 },
    { key: '300', l: 0.78, cMult: 0.75 },
    { key: '400', l: 0.68, cMult: 0.92 },
    { key: '500', l: 0.58, cMult: 1.0 },
    { key: '600', l: 0.48, cMult: 0.95 },
    { key: '700', l: 0.39, cMult: 0.85 },
    { key: '800', l: 0.31, cMult: 0.7 },
    { key: '900', l: 0.24, cMult: 0.55 },
    { key: '950', l: 0.17, cMult: 0.4 },
  ];

  const out: Record<string, string> = {};
  for (const s of stops) {
    const rgb = oklchToSrgb({ l: s.l, c: ok.c * s.cMult, h: ok.h, a: 1 });
    out[s.key] = formatColorAll(rgb).hex;
  }
  return out;
}
