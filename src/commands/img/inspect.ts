import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { ToolHandler } from '../../core/types.js';
import { extractPalette } from '../../lib/mmcq.js';

function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

export const handler: ToolHandler = async (args) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const inputPath = path.resolve(cleanPath(rawInput));
  const colorCount = args.colors !== undefined ? Number(args.colors) : 5;
  if (!Number.isFinite(colorCount) || colorCount < 2 || colorCount > 16) {
    throw new PixyError('--colors must be between 2 and 16.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const fileStat = await fs.stat(inputPath);
  const instance = sharp(inputPath);
  const [meta, stats, sample] = await Promise.all([
    instance.metadata(),
    instance.stats(),
    sharp(inputPath)
      .resize(32, 32, { fit: 'inside' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true }),
  ]);

  const palette = extractPalette(new Uint8Array(sample.data), colorCount);
  const dom = stats.dominant;

  const data = {
    path: inputPath,
    format: meta.format ?? null,
    // As displayed (EXIF orientation applied), matching --crop/--zoom coordinates and every output.
    width: meta.autoOrient.width ?? null,
    height: meta.autoOrient.height ?? null,
    channels: meta.channels ?? null,
    hasAlpha: Boolean(meta.hasAlpha),
    space: meta.space ?? null,
    density: meta.density ?? null,
    orientation: meta.orientation ?? null,
    pages: meta.pages ?? null,
    sizeBytes: fileStat.size,
    hasExif: Boolean(meta.exif),
    hasIcc: Boolean(meta.icc),
    dominant: {
      hex: rgbToHex(dom.r, dom.g, dom.b),
      r: dom.r,
      g: dom.g,
      b: dom.b,
    },
    palette,
  };

  const paletteStr = palette.map((p) => `${p.hex} (${p.percent}%)`).join(', ');
  const text = [
    `File: ${data.path}`,
    `Format: ${data.format ?? 'unknown'} | ${data.width ?? '?'}x${data.height ?? '?'} | ${data.sizeBytes} bytes`,
    `Space: ${data.space ?? 'unknown'} | Channels: ${data.channels ?? '?'} | Alpha: ${data.hasAlpha} | EXIF: ${data.hasExif} | ICC: ${data.hasIcc}`,
    `Dominant: ${data.dominant.hex}`,
    `Palette: ${paletteStr || 'none'}`,
  ].join('\n');

  return { data, text };
};
