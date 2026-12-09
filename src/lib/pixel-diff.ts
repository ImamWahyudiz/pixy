/**
 * Perceptual YIQ pixel diff with Vysniauskas (2009) 3x3 anti-aliasing detection.
 * Algorithm reference: Mapbox `pixelmatch` v6 (ISC License).
 */

export interface PixelDiffOptions {
  threshold?: number;
  includeAA?: boolean;
  alpha?: number;
  aaColor?: [number, number, number];
  diffColor?: [number, number, number];
}

export interface PixelDiffOutput {
  mismatchPixels: number;
  totalPixels: number;
  mismatchPercent: number;
  identical: boolean;
  diffBuffer: Uint8Array;
}

function rgb2y(r: number, g: number, b: number): number {
  return r * 0.29889531 + g * 0.58662247 + b * 0.11448223;
}
function rgb2i(r: number, g: number, b: number): number {
  return r * 0.59597799 - g * 0.2741761 - b * 0.32180189;
}
function rgb2q(r: number, g: number, b: number): number {
  return r * 0.21147017 - g * 0.52261711 + b * 0.31114694;
}

function blendWhite(c: number, a: number): number {
  return 255 + (c - 255) * a;
}

function colorDelta(img1: Uint8Array, img2: Uint8Array, k: number, m: number, yOnly: boolean): number {
  let r1 = img1[k];
  let g1 = img1[k + 1];
  let b1 = img1[k + 2];
  let a1 = img1[k + 3];

  let r2 = img2[m];
  let g2 = img2[m + 1];
  let b2 = img2[m + 2];
  let a2 = img2[m + 3];

  if (a1 === a2 && r1 === r2 && g1 === g2 && b1 === b2) return 0;

  if (a1 < 255) {
    a1 /= 255;
    r1 = blendWhite(r1, a1);
    g1 = blendWhite(g1, a1);
    b1 = blendWhite(b1, a1);
  }
  if (a2 < 255) {
    a2 /= 255;
    r2 = blendWhite(r2, a2);
    g2 = blendWhite(g2, a2);
    b2 = blendWhite(b2, a2);
  }

  const y1 = rgb2y(r1, g1, b1);
  const y2 = rgb2y(r2, g2, b2);
  const y = y1 - y2;
  if (yOnly) return y;

  const i = rgb2i(r1, g1, b1) - rgb2i(r2, g2, b2);
  const q = rgb2q(r1, g1, b1) - rgb2q(r2, g2, b2);
  const delta = 0.5053 * y * y + 0.299 * i * i + 0.1957 * q * q;
  return y1 > y2 ? -delta : delta;
}

function hasManySiblings(img: Uint8Array, x1: number, y1: number, width: number, height: number): boolean {
  const x0 = Math.max(x1 - 1, 0);
  const y0 = Math.max(y1 - 1, 0);
  const x2 = Math.min(x1 + 1, width - 1);
  const y2 = Math.min(y1 + 1, height - 1);
  const pos = (y1 * width + x1) * 4;
  let zeroes = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;

  for (let x = x0; x <= x2; x++) {
    for (let y = y0; y <= y2; y++) {
      if (x === x1 && y === y1) continue;
      const pos2 = (y * width + x) * 4;
      if (
        img[pos] === img[pos2] &&
        img[pos + 1] === img[pos2 + 1] &&
        img[pos + 2] === img[pos2 + 2] &&
        img[pos + 3] === img[pos2 + 3]
      ) {
        zeroes++;
      }
      if (zeroes > 2) return true;
    }
  }
  return false;
}

function antialiased(img1: Uint8Array, x1: number, y1: number, width: number, height: number, img2: Uint8Array): boolean {
  const x0 = Math.max(x1 - 1, 0);
  const y0 = Math.max(y1 - 1, 0);
  const x2 = Math.min(x1 + 1, width - 1);
  const y2 = Math.min(y1 + 1, height - 1);
  const pos = (y1 * width + x1) * 4;
  let zeroes = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;
  let min = 0;
  let max = 0;
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;

  for (let x = x0; x <= x2; x++) {
    for (let y = y0; y <= y2; y++) {
      if (x === x1 && y === y1) continue;
      const delta = colorDelta(img1, img1, pos, (y * width + x) * 4, true);
      if (delta === 0) {
        zeroes++;
        if (zeroes > 2) return false;
      } else if (delta < min) {
        min = delta;
        minX = x;
        minY = y;
      } else if (delta > max) {
        max = delta;
        maxX = x;
        maxY = y;
      }
    }
  }

  if (min === 0 || max === 0) return false;
  return (
    (hasManySiblings(img1, minX, minY, width, height) && hasManySiblings(img2, minX, minY, width, height)) ||
    (hasManySiblings(img1, maxX, maxY, width, height) && hasManySiblings(img2, maxX, maxY, width, height))
  );
}

function drawPixel(output: Uint8Array, pos: number, r: number, g: number, b: number): void {
  output[pos] = r;
  output[pos + 1] = g;
  output[pos + 2] = b;
  output[pos + 3] = 255;
}

export function diffRgbaBuffers(
  img1: Uint8Array,
  img2: Uint8Array,
  width: number,
  height: number,
  options: PixelDiffOptions = {}
): PixelDiffOutput {
  const threshold = options.threshold ?? 0.1;
  const includeAA = options.includeAA ?? false;
  const alpha = options.alpha ?? 0.1;
  const aaColor = options.aaColor ?? [255, 255, 0];
  const diffColor = options.diffColor ?? [255, 0, 0];

  const maxDelta = 35215 * threshold * threshold;
  const totalPixels = width * height;
  const diffBuffer = new Uint8Array(totalPixels * 4);
  let mismatchPixels = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pos = (y * width + x) * 4;
      const delta = colorDelta(img1, img2, pos, pos, false);

      if (Math.abs(delta) > maxDelta) {
        if (!includeAA && (antialiased(img1, x, y, width, height, img2) || antialiased(img2, x, y, width, height, img1))) {
          drawPixel(diffBuffer, pos, aaColor[0], aaColor[1], aaColor[2]);
        } else {
          drawPixel(diffBuffer, pos, diffColor[0], diffColor[1], diffColor[2]);
          mismatchPixels++;
        }
      } else {
        const val = blendWhite(rgb2y(img1[pos], img1[pos + 1], img1[pos + 2]), (alpha * img1[pos + 3]) / 255);
        drawPixel(diffBuffer, pos, val, val, val);
      }
    }
  }

  const mismatchPercent = totalPixels === 0 ? 0 : Math.round((mismatchPixels / totalPixels) * 10000) / 100;
  return {
    mismatchPixels,
    totalPixels,
    mismatchPercent,
    identical: mismatchPixels === 0,
    diffBuffer,
  };
}
