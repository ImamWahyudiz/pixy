/**
 * Flattens CSS custom properties (`var(--x, fallback)`), `color-mix(in srgb, ...)`,
 * external `@import` rules, and webfont stacks in SVGs so librsvg / Sharp
 * rasterizes accurate colors offline.
 */

export interface FlattenSvgOptions {
  fallbackFont?: string;
  monoFont?: string;
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(raw: string): Rgba | null {
  const s = raw.trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (s === 'white') return { r: 255, g: 255, b: 255, a: 1 };
  if (s === 'black') return { r: 0, g: 0, b: 0, a: 1 };

  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }

  const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+%?))?\s*\)$/);
  if (rgb) {
    const aRaw = rgb[4];
    const a = aRaw ? (aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : Number(aRaw)) : 1;
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a };
  }

  const rgbSpace = s.match(/^rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/);
  if (rgbSpace) {
    const aRaw = rgbSpace[4];
    const a = aRaw ? (aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : Number(aRaw)) : 1;
    return { r: Number(rgbSpace[1]), g: Number(rgbSpace[2]), b: Number(rgbSpace[3]), a };
  }

  const hsl = s.match(/^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (hsl) {
    const h = (((Number(hsl[1]) % 360) + 360) % 360) / 360;
    const sat = Math.max(0, Math.min(1, Number(hsl[2]) / 100));
    const light = Math.max(0, Math.min(1, Number(hsl[3]) / 100));
    const aRaw = hsl[4];
    const a = aRaw ? (aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : Number(aRaw)) : 1;
    const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
    const p = 2 * light - q;
    const hue2rgb = (t: number) => {
      let tt = t;
      if (tt < 0) tt += 1;
      if (tt > 1) tt -= 1;
      if (tt < 1 / 6) return p + (q - p) * 6 * tt;
      if (tt < 1 / 2) return q;
      if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
      return p;
    };
    return {
      r: hue2rgb(h + 1 / 3) * 255,
      g: hue2rgb(h) * 255,
      b: hue2rgb(h - 1 / 3) * 255,
      a,
    };
  }

  return null;
}

function formatColor(c: Rgba): string {
  const r = Math.max(0, Math.min(255, Math.round(c.r)));
  const g = Math.max(0, Math.min(255, Math.round(c.g)));
  const b = Math.max(0, Math.min(255, Math.round(c.b)));
  if (c.a >= 0.999) {
    return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  const a = Math.max(0, Math.min(1, Math.round(c.a * 1000) / 1000));
  return `rgba(${r},${g},${b},${a})`;
}

function splitTopLevelCommas(expr: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(expr.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(expr.slice(start).trim());
  return parts;
}

function findMatchingParen(str: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === '(') depth++;
    else if (str[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseColorStop(part: string): { color: Rgba; pct?: number } | null {
  const m = part.match(/^(.*?)\s+([\d.]+)%\s*$/);
  if (m) {
    const color = parseColor(m[1]);
    if (!color) return null;
    return { color, pct: Number(m[2]) };
  }
  const color = parseColor(part);
  if (!color) return null;
  return { color };
}

function resolveColorMixOnce(input: string): string {
  const token = 'color-mix(';
  let idx = input.toLowerCase().indexOf(token);
  if (idx === -1) return input;

  let out = '';
  let cursor = 0;
  while (idx !== -1) {
    const openIdx = idx + token.length - 1;
    const closeIdx = findMatchingParen(input, openIdx);
    if (closeIdx === -1) break;

    out += input.slice(cursor, idx);
    const inner = input.slice(openIdx + 1, closeIdx);
    const parts = splitTopLevelCommas(inner);

    let replaced: string | null = null;
    if (parts.length === 3 && parts[0].toLowerCase().startsWith('in srgb')) {
      const s1 = parseColorStop(parts[1]);
      const s2 = parseColorStop(parts[2]);
      if (s1 && s2) {
        let p1 = s1.pct;
        let p2 = s2.pct;
        if (p1 !== undefined && p2 === undefined) p2 = 100 - p1;
        else if (p2 !== undefined && p1 === undefined) p1 = 100 - p2;
        else if (p1 === undefined && p2 === undefined) {
          p1 = 50;
          p2 = 50;
        }
        const sum = (p1 ?? 50) + (p2 ?? 50);
        if (sum > 0) {
          const w1 = (p1 ?? 50) / sum;
          const w2 = (p2 ?? 50) / sum;
          const a = s1.color.a * w1 + s2.color.a * w2;
          const r = a > 0 ? (s1.color.r * s1.color.a * w1 + s2.color.r * s2.color.a * w2) / a : 0;
          const g = a > 0 ? (s1.color.g * s1.color.a * w1 + s2.color.g * s2.color.a * w2) / a : 0;
          const b = a > 0 ? (s1.color.b * s1.color.a * w1 + s2.color.b * s2.color.a * w2) / a : 0;
          replaced = formatColor({ r, g, b, a });
        }
      }
    }

    out += replaced ?? input.slice(idx, closeIdx + 1);
    cursor = closeIdx + 1;
    idx = input.toLowerCase().indexOf(token, cursor);
  }
  out += input.slice(cursor);
  return out;
}

function resolveVarsOnce(input: string, vars: Map<string, string>): string {
  const token = 'var(';
  let idx = input.indexOf(token);
  if (idx === -1) return input;

  let out = '';
  let cursor = 0;
  while (idx !== -1) {
    const openIdx = idx + token.length - 1;
    const closeIdx = findMatchingParen(input, openIdx);
    if (closeIdx === -1) break;

    out += input.slice(cursor, idx);
    const inner = input.slice(openIdx + 1, closeIdx);
    const commaIdx = (() => {
      let depth = 0;
      for (let i = 0; i < inner.length; i++) {
        if (inner[i] === '(') depth++;
        else if (inner[i] === ')') depth = Math.max(0, depth - 1);
        else if (inner[i] === ',' && depth === 0) return i;
      }
      return -1;
    })();

    const name = (commaIdx === -1 ? inner : inner.slice(0, commaIdx)).trim();
    const fallback = commaIdx === -1 ? undefined : inner.slice(commaIdx + 1).trim();
    const val = vars.get(name);
    if (val !== undefined && val !== '') {
      out += val;
    } else if (fallback !== undefined) {
      out += fallback;
    } else {
      out += input.slice(idx, closeIdx + 1);
    }

    cursor = closeIdx + 1;
    idx = input.indexOf(token, cursor);
  }
  out += input.slice(cursor);
  return out;
}

function resolveExpr(expr: string, vars: Map<string, string>): string {
  let current = expr;
  for (let pass = 0; pass < 6; pass++) {
    const next = resolveColorMixOnce(resolveVarsOnce(current, vars));
    if (next === current) break;
    current = next;
  }
  return current;
}

export function flattenSvgCss(svg: string, options: FlattenSvgOptions = {}): string {
  const fallbackFont = options.fallbackFont ?? "'Segoe UI', Arial, sans-serif";
  const monoFont = options.monoFont ?? "'Consolas', 'DejaVu Sans Mono', monospace";

  // 1. Strip @import url(...) rules so librsvg stays 100% offline
  let result = svg.replace(/@import\s+url\([^)]*\)\s*;?/gi, '');

  // 2. Collect CSS custom properties from <svg style="..."> and <style> blocks
  const vars = new Map<string, string>();
  const declRegex = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;}{]+);?/g;

  const svgTagMatch = result.match(/<svg\b[^>]*\bstyle=(["'])([\s\S]*?)\1/i);
  if (svgTagMatch) {
    let m: RegExpExecArray | null;
    while ((m = declRegex.exec(svgTagMatch[2])) !== null) {
      vars.set(m[1].trim(), m[2].trim());
    }
  }

  const styleBlockRegex = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let styleMatch: RegExpExecArray | null;
  while ((styleMatch = styleBlockRegex.exec(result)) !== null) {
    let m: RegExpExecArray | null;
    declRegex.lastIndex = 0;
    while ((m = declRegex.exec(styleMatch[1])) !== null) {
      if (!vars.has(m[1].trim())) {
        vars.set(m[1].trim(), m[2].trim());
      }
    }
  }

  // 3. Iteratively resolve chained variables & color-mix() in the map
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const [key, value] of vars.entries()) {
      const resolved = resolveExpr(value, vars);
      if (resolved !== value) {
        vars.set(key, resolved);
        changed = true;
      }
    }
    if (!changed) break;
  }

  // 4. Resolve expressions across the SVG and remove --var declarations ONLY inside <style> and style="..."
  result = resolveExpr(result, vars);
  result = result.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (block) =>
    block.replace(/--[a-zA-Z0-9_-]+\s*:\s*[^;}{]+;?/g, '')
  );
  result = result.replace(/\bstyle=(["'])([\s\S]*?)\1/gi, (_m, q: string, val: string) => {
    const cleaned = val.replace(/--[a-zA-Z0-9_-]+\s*:\s*[^;}{]+;?/g, '');
    return `style=${q}${cleaned}${q}`;
  });

  // 5. Rewrite webfont stacks ONLY inside <style> blocks and font-family attributes
  const rewriteFontStack = (cssText: string): string =>
    cssText
      .replace(/(['"])JetBrains Mono\1(?:\s*,\s*[^;}"']+)?/gi, monoFont)
      .replace(/(['"])Inter\1(?:\s*,\s*[^;}"']+)?/gi, fallbackFont)
      .replace(/(font-family\s*:\s*)JetBrains Mono(?:\s*,\s*[^;}"']+)?/gi, `$1${monoFont}`)
      .replace(/(font-family\s*:\s*)Inter(?:\s*,\s*[^;}"']+)?/gi, `$1${fallbackFont}`);

  result = result.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (block) => rewriteFontStack(block));
  result = result.replace(/\bfont-family=(["'])([\s\S]*?)\1/gi, (_m, q: string, val: string) => {
    let updated = val
      .replace(/['"]?JetBrains Mono['"]?(?:\s*,\s*[^"']+)?/gi, monoFont)
      .replace(/['"]?Inter['"]?(?:\s*,\s*[^"']+)?/gi, fallbackFont);
    if (q === "'") {
      updated = updated.replace(/'/g, '"');
    }
    return `font-family=${q}${updated}${q}`;
  });

  // 6. librsvg ignores CSS `background:` / `background-color:` on <svg>; inject a background <rect> when present
  const rootOpenMatch = result.match(/<svg\b[^>]*\bstyle=(["'])([\s\S]*?)\1[^>]*>/i);
  if (rootOpenMatch) {
    const bgMatch = rootOpenMatch[2].match(/\bbackground(?:-color)?\s*:\s*([^;]+)/i);
    if (bgMatch) {
      const bgVal = bgMatch[1].trim();
      if (bgVal && bgVal.toLowerCase() !== 'transparent' && bgVal.toLowerCase() !== 'none') {
        const vbMatch = rootOpenMatch[0].match(/\bviewBox=(["'])\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\1/i);
        const rectAttrs = vbMatch
          ? `x="${vbMatch[2]}" y="${vbMatch[3]}" width="${vbMatch[4]}" height="${vbMatch[5]}"`
          : `width="100%" height="100%"`;
        const insertAt = (rootOpenMatch.index ?? 0) + rootOpenMatch[0].length;
        result =
          result.slice(0, insertAt) +
          `\n<rect ${rectAttrs} fill="${bgVal}"/>` +
          result.slice(insertAt);
      }
    }
  }

  return result;
}
