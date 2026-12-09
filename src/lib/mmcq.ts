/**
 * Median-Cut (MMCQ) color quantization over raw RGBA pixels.
 * Algorithm reference: `quantize` (MIT License).
 */

export interface PaletteSwatch {
  hex: string;
  r: number;
  g: number;
  b: number;
  percent: number;
}

const SIGBITS = 5;
const RSHIFT = 8 - SIGBITS;
const HISTOSIZE = 1 << (3 * SIGBITS);

function colorIndex(r: number, g: number, b: number): number {
  return (r << (2 * SIGBITS)) + (g << SIGBITS) + b;
}

function toHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

interface VBox {
  r1: number;
  r2: number;
  g1: number;
  g2: number;
  b1: number;
  b2: number;
  count: number;
  volume: number;
}

function buildBox(
  histo: Uint32Array,
  r1: number,
  r2: number,
  g1: number,
  g2: number,
  b1: number,
  b2: number
): VBox {
  let count = 0;
  for (let r = r1; r <= r2; r++) {
    for (let g = g1; g <= g2; g++) {
      for (let b = b1; b <= b2; b++) {
        count += histo[colorIndex(r, g, b)];
      }
    }
  }
  const volume = (r2 - r1 + 1) * (g2 - g1 + 1) * (b2 - b1 + 1);
  return { r1, r2, g1, g2, b1, b2, count, volume };
}

function boxAverage(histo: Uint32Array, box: VBox): { r: number; g: number; b: number; count: number } {
  const mult = 1 << (8 - SIGBITS);
  let total = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;

  for (let r = box.r1; r <= box.r2; r++) {
    for (let g = box.g1; g <= box.g2; g++) {
      for (let b = box.b1; b <= box.b2; b++) {
        const c = histo[colorIndex(r, g, b)];
        if (c > 0) {
          total += c;
          rSum += c * (r + 0.5) * mult;
          gSum += c * (g + 0.5) * mult;
          bSum += c * (b + 0.5) * mult;
        }
      }
    }
  }

  if (total === 0) {
    return {
      r: Math.round(((box.r1 + box.r2 + 1) * mult) / 2),
      g: Math.round(((box.g1 + box.g2 + 1) * mult) / 2),
      b: Math.round(((box.b1 + box.b2 + 1) * mult) / 2),
      count: 0,
    };
  }

  return {
    r: Math.round(rSum / total),
    g: Math.round(gSum / total),
    b: Math.round(bSum / total),
    count: total,
  };
}

function splitBox(histo: Uint32Array, box: VBox): [VBox, VBox] | null {
  if (box.count === 0) return null;
  const rw = box.r2 - box.r1 + 1;
  const gw = box.g2 - box.g1 + 1;
  const bw = box.b2 - box.b1 + 1;
  if (rw === 1 && gw === 1 && bw === 1) return null;

  const axis: 'r' | 'g' | 'b' = rw >= gw && rw >= bw ? 'r' : gw >= rw && gw >= bw ? 'g' : 'b';
  const start = axis === 'r' ? box.r1 : axis === 'g' ? box.g1 : box.b1;
  const end = axis === 'r' ? box.r2 : axis === 'g' ? box.g2 : box.b2;
  if (start === end) return null;

  const partials: number[] = [];
  let running = 0;

  for (let i = start; i <= end; i++) {
    let slice = 0;
    if (axis === 'r') {
      for (let g = box.g1; g <= box.g2; g++) {
        for (let b = box.b1; b <= box.b2; b++) slice += histo[colorIndex(i, g, b)];
      }
    } else if (axis === 'g') {
      for (let r = box.r1; r <= box.r2; r++) {
        for (let b = box.b1; b <= box.b2; b++) slice += histo[colorIndex(r, i, b)];
      }
    } else {
      for (let r = box.r1; r <= box.r2; r++) {
        for (let g = box.g1; g <= box.g2; g++) slice += histo[colorIndex(r, g, i)];
      }
    }
    running += slice;
    partials.push(running);
  }

  const half = running / 2;
  let cutIndex = 0;
  for (let idx = 0; idx < partials.length - 1; idx++) {
    if (partials[idx] >= half) {
      cutIndex = idx;
      break;
    }
    cutIndex = idx;
  }

  const splitVal = Math.min(end - 1, start + cutIndex);
  if (axis === 'r') {
    return [
      buildBox(histo, box.r1, splitVal, box.g1, box.g2, box.b1, box.b2),
      buildBox(histo, splitVal + 1, box.r2, box.g1, box.g2, box.b1, box.b2),
    ];
  }
  if (axis === 'g') {
    return [
      buildBox(histo, box.r1, box.r2, box.g1, splitVal, box.b1, box.b2),
      buildBox(histo, box.r1, box.r2, splitVal + 1, box.g2, box.b1, box.b2),
    ];
  }
  return [
    buildBox(histo, box.r1, box.r2, box.g1, box.g2, box.b1, splitVal),
    buildBox(histo, box.r1, box.r2, box.g1, box.g2, splitVal + 1, box.b2),
  ];
}

export function extractPalette(rgba: Uint8Array, maxColors = 5): PaletteSwatch[] {
  const histo = new Uint32Array(HISTOSIZE);
  let rMin = 31;
  let rMax = 0;
  let gMin = 31;
  let gMax = 0;
  let bMin = 31;
  let bMax = 0;
  let validPixels = 0;

  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const r = rgba[i] >> RSHIFT;
    const g = rgba[i + 1] >> RSHIFT;
    const b = rgba[i + 2] >> RSHIFT;
    histo[colorIndex(r, g, b)]++;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
    validPixels++;
  }

  if (validPixels === 0) return [];

  const boxes: VBox[] = [buildBox(histo, rMin, rMax, gMin, gMax, bMin, bMax)];
  let iters = 0;
  while (boxes.length < maxColors && iters < maxColors * 4) {
    iters++;
    boxes.sort((a, b) => b.count * b.volume - a.count * a.volume);
    const target = boxes.find((b) => b.count > 0 && b.volume > 1);
    if (!target) break;
    const split = splitBox(histo, target);
    if (!split) break;
    const idx = boxes.indexOf(target);
    boxes.splice(idx, 1, split[0], split[1]);
  }

  return boxes
    .map((b) => boxAverage(histo, b))
    .filter((avg) => avg.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, maxColors)
    .map((avg) => ({
      hex: toHex(avg.r, avg.g, avg.b),
      r: avg.r,
      g: avg.g,
      b: avg.b,
      percent: Math.round((avg.count / validPixels) * 1000) / 10,
    }));
}
