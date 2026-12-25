import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { assertNotInput, chooseImageFormat, resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';

function parseQuad(raw: string, flagName: string): [number, number, number, number] {
  const parts = raw.split(',').map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
    throw new PixyError(`Invalid ${flagName} format. Expected "x,y,w,h" or "t,r,b,l" numbers.`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  return [Math.round(parts[0]), Math.round(parts[1]), Math.round(parts[2]), Math.round(parts[3])];
}

function parsePad(raw: string): { top: number; right: number; bottom: number; left: number } {
  const parts = raw.split(',').map((p) => Number(p.trim()));
  if (parts.length === 1 && Number.isFinite(parts[0]) && parts[0] >= 0) {
    const v = Math.round(parts[0]);
    return { top: v, right: v, bottom: v, left: v };
  }
  const [top, right, bottom, left] = parseQuad(raw, '--pad');
  return { top, right, bottom, left };
}

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const inputPath = path.resolve(cleanPath(rawInput));
  const meta = await sharp(inputPath).metadata();
  if (!meta.width || !meta.height) {
    throw new PixyError(`Unable to read image dimensions: ${inputPath}`, {
      code: 'INVALID_IMAGE',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  // Orient first so crop, zoom, and resize use the coordinates the user sees.
  const format = chooseImageFormat({
    output: args.output,
    requested: typeof args.format === 'string' && args.format !== 'original' ? args.format : undefined,
    fallback: meta.compression === 'av1' ? 'avif' : ['jpeg', 'webp', 'gif'].includes(meta.format) ? meta.format : 'png',
    supported: ['png', 'webp', 'jpeg', 'avif', 'gif'],
  });
  const pages = meta.pages ?? 1;
  // sharp stacks the frames vertically, so it cannot trim or rotate them and a flip reverses their order
  const canAnimate = (meta.format === 'gif' || meta.format === 'webp') && (format === 'gif' || format === 'webp');
  const animated = pages > 1 && canAnimate && !args.trim && !args.flip && args.rotate === undefined;
  if (pages > 1 && !animated) {
    ctx.warn(
      `The image has ${pages} frames or pages; only the first was used${canAnimate ? ' because --trim, --rotate, and --flip work on still images' : ''}.`
    );
  }

  let pipeline = sharp(inputPath, { animated }).autoOrient();
  if (args.keepMetadata) {
    pipeline = pipeline.keepMetadata();
  }

  // 1. Crop or Zoom-Inspect
  if (typeof args.zoom === 'string') {
    const [left, top, width, height] = parseQuad(args.zoom, '--zoom');
    if (width <= 0 || height <= 0) {
      throw new PixyError('--zoom width and height must be > 0.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const scale = args.scale !== undefined ? Number(args.scale) : 2;
    if (!Number.isFinite(scale) || scale < 1 || scale > 4) {
      throw new PixyError('--scale must be between 1 and 4.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    pipeline = pipeline.extract({ left, top, width, height });
    if (scale > 1) {
      pipeline = pipeline
        .resize({
          width: Math.round(width * scale),
          height: Math.round(height * scale),
          kernel: sharp.kernel.lanczos3,
          fastShrinkOnLoad: false,
        })
        .sharpen({ sigma: 0.8, m1: 0.5, m2: 1.5 });
    }
  } else if (typeof args.crop === 'string') {
    const [left, top, width, height] = parseQuad(args.crop, '--crop');
    if (width <= 0 || height <= 0) {
      throw new PixyError('--crop width and height must be > 0.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    pipeline = pipeline.extract({ left, top, width, height });
  }

  // 2. Trim
  if (args.trim) {
    pipeline = pipeline.trim();
  }

  // 3. Rotate / Flip / Flop
  if (args.rotate !== undefined) {
    pipeline = pipeline.rotate(Number(args.rotate));
  }
  if (args.flip) {
    pipeline = pipeline.flip();
  }
  if (args.flop) {
    pipeline = pipeline.flop();
  }

  // 4. Resize
  const width = args.width !== undefined ? Number(args.width) : undefined;
  const height = args.height !== undefined ? Number(args.height) : undefined;
  const bg = typeof args.bg === 'string' ? args.bg : { r: 0, g: 0, b: 0, alpha: 0 };
  if (width !== undefined || height !== undefined) {
    const fit = (typeof args.fit === 'string' ? args.fit : 'inside') as
      | 'cover'
      | 'contain'
      | 'fill'
      | 'inside'
      | 'outside';
    pipeline = pipeline.resize({
      width,
      height,
      fit,
      background: bg,
      kernel: sharp.kernel.lanczos3,
    });
  }

  // 5. Pad
  if (typeof args.pad === 'string') {
    const pad = parsePad(args.pad);
    pipeline = pipeline.extend({
      ...pad,
      background: bg,
    });
  }

  // 6. Output format
  const quality = args.quality !== undefined ? Number(args.quality) : 90;
  const inputExt = path.extname(inputPath).toLowerCase();
  const outExt = format === 'jpeg' ? (inputExt === '.jpeg' ? '.jpeg' : '.jpg') : `.${format}`;

  if (format === 'png') {
    pipeline = pipeline.png({ compressionLevel: 8 });
  } else if (format === 'webp') {
    pipeline = pipeline.webp({ quality, effort: 6 });
  } else if (format === 'avif') {
    pipeline = pipeline.avif({ quality, effort: 4 });
  } else if (format === 'gif') {
    pipeline = pipeline.gif();
  } else {
    // JPEG has no transparency; without a background it turns black.
    const solid = typeof args.bg === 'string' && args.bg !== 'transparent' ? args.bg : '#ffffff';
    pipeline = pipeline.flatten({ background: solid }).jpeg({ quality, mozjpeg: true });
  }

  const baseName = path.parse(inputPath).name;
  const defaultFilename = `${baseName}_transformed${outExt}`;
  const outPath = await resolveFileOutput({
    inputPath,
    domain: 'img',
    action: 'transform',
    defaultFilename,
    explicitOutput: typeof args.output === 'string' ? args.output : undefined,
    noClobber: ctx.noClobber,
    allowStdout: false,
  });

  assertNotInput(inputPath, outPath);
  const info = await pipeline.toFile(outPath);

  return {
    data: {
      input: inputPath,
      output: outPath,
      width: info.width,
      height: info.pageHeight ?? info.height,
      format: info.format,
      sizeBytes: info.size,
    },
    text: `Saved transformed image: ${outPath} (${info.width}x${info.pageHeight ?? info.height}, ${info.size} bytes)`,
  };
};
