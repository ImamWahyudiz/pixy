import path from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { chooseImageFormat, resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';

function normalizeInputs(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  return list
    .map((item) => cleanPath(String(item ?? '')).trim())
    .filter(Boolean)
    .map((p) => path.resolve(p));
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildLabelSvg(text: string, width: number, height: number): Buffer {
  const maxChars = Math.max(4, Math.floor((width - 16) / 7.5));
  const clipped = text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#111827" fill-opacity="0.9"/>
  <text x="${Math.round(width / 2)}" y="${Math.round(height / 2) + 4}" text-anchor="middle" fill="#f9fafb" font-family="sans-serif" font-size="13" font-weight="600">${escapeXml(clipped)}</text>
</svg>`;
  return Buffer.from(svg, 'utf8');
}

export const handler: ToolHandler = async (args, ctx) => {
  const inputs = normalizeInputs(args.inputs);
  if (inputs.length < 2) {
    throw new PixyError('img stitch requires at least 2 input images.', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const rawDir = typeof args.direction === 'string' ? args.direction : 'horizontal';
  const hasCols = args.cols !== undefined;
  const direction: 'horizontal' | 'vertical' | 'grid' =
    hasCols && rawDir !== 'vertical' ? 'grid' : (rawDir as 'horizontal' | 'vertical' | 'grid');

  const cols =
    direction === 'horizontal'
      ? inputs.length
      : direction === 'vertical'
        ? 1
        : Math.max(1, Number(args.cols ?? Math.ceil(Math.sqrt(inputs.length))));
  const rows = Math.ceil(inputs.length / cols);

  const gap = args.gap !== undefined ? Math.max(0, Math.round(Number(args.gap))) : 8;
  const bg = typeof args.bg === 'string' && args.bg.trim() ? args.bg.trim() : '#ffffff';
  const tileWidth = args.width !== undefined ? Math.round(Number(args.width)) : undefined;
  const tileHeight = args.height !== undefined ? Math.round(Number(args.height)) : undefined;

  const rawLabels = typeof args.labels === 'string' ? args.labels.trim() : '';
  const hasLabels = rawLabels.length > 0;
  const customLabels =
    hasLabels && rawLabels.toLowerCase() !== 'auto'
      ? rawLabels.split(',').map((s) => s.trim())
      : [];
  const labelHeight = hasLabels ? 28 : 0;

  const tiles: { buffer: Buffer; width: number; height: number; label: string }[] = [];
  for (let i = 0; i < inputs.length; i++) {
    const filePath = inputs[i];
    let img = sharp(filePath).autoOrient();
    if (tileWidth !== undefined || tileHeight !== undefined) {
      img = img.resize({
        width: tileWidth,
        height: tileHeight,
        fit: 'contain',
        background: bg,
        kernel: sharp.kernel.lanczos3,
      });
    }
    const { data, info } = await img.png().toBuffer({ resolveWithObject: true });
    const label = hasLabels ? customLabels[i] || path.basename(filePath) : '';
    tiles.push({ buffer: data, width: info.width, height: info.height, label });
  }

  const colWidths = Array.from({ length: cols }, () => 0);
  const rowHeights = Array.from({ length: rows }, () => 0);
  for (let i = 0; i < tiles.length; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    colWidths[c] = Math.max(colWidths[c], tiles[i].width);
    rowHeights[r] = Math.max(rowHeights[r], tiles[i].height + labelHeight);
  }

  const canvasWidth = gap * (cols + 1) + colWidths.reduce((a, b) => a + b, 0);
  const canvasHeight = gap * (rows + 1) + rowHeights.reduce((a, b) => a + b, 0);

  const composites: OverlayOptions[] = [];
  let yCursor = gap;
  for (let r = 0; r < rows; r++) {
    let xCursor = gap;
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (idx < tiles.length) {
        const tile = tiles[idx];
        if (hasLabels) {
          composites.push({
            input: buildLabelSvg(tile.label, tile.width, labelHeight),
            left: xCursor,
            top: yCursor,
          });
        }
        composites.push({
          input: tile.buffer,
          left: xCursor,
          top: yCursor + labelHeight,
        });
      }
      xCursor += colWidths[c] + gap;
    }
    yCursor += rowHeights[r] + gap;
  }

  const format = chooseImageFormat({
    output: args.output,
    requested: typeof args.format === 'string' ? args.format : undefined,
    fallback: 'png',
    supported: ['png', 'webp', 'jpeg'],
  });
  const quality = args.quality !== undefined ? Number(args.quality) : 90;
  const outExt = format === 'jpeg' ? '.jpg' : `.${format}`;

  let pipeline = sharp({
    create: {
      width: canvasWidth,
      height: canvasHeight,
      channels: 4,
      background: bg,
    },
  }).composite(composites);

  if (format === 'webp') {
    pipeline = pipeline.webp({ quality, effort: 6 });
  } else if (format === 'jpeg') {
    pipeline = pipeline.jpeg({ quality, mozjpeg: true });
  } else {
    pipeline = pipeline.png({ compressionLevel: 8 });
  }

  const firstBase = path.parse(inputs[0]).name;
  const outPath = await resolveFileOutput({
    inputPath: inputs[0],
    domain: 'img',
    action: 'stitch',
    defaultFilename: `${firstBase}_stitched${outExt}`,
    explicitOutput: typeof args.output === 'string' ? args.output : undefined,
    noClobber: ctx.noClobber,
    allowStdout: false,
  });

  const info = await pipeline.toFile(outPath);

  return {
    data: {
      inputs,
      output: outPath,
      direction,
      cols,
      rows,
      count: tiles.length,
      width: info.width,
      height: info.height,
      format: info.format,
      sizeBytes: info.size,
    },
    text: `Stitched ${tiles.length} images (${cols}x${rows}, ${info.width}x${info.height}) -> ${outPath}`,
  };
};
