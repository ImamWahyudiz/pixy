import fs from 'node:fs/promises';
import path from 'node:path';
import { ExitCode, PixyError, reportBatchFailures } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import {
  assertNotInput,
  assertWritable,
  chooseImageFormat,
  createBatchNamer,
  getAvailableOutputPath,
  getDefaultOutputDir,
  resolveFileOutput,
} from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { packIco } from '../../lib/ico.js';

export type ImageTargetFormat = 'jpg' | 'jpeg' | 'jfif' | 'png' | 'webp' | 'avif' | 'ico' | 'tiff' | 'gif';

const SUPPORTED_INPUT_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.jfif',
  '.png',
  '.webp',
  '.avif',
  '.gif',
  '.tiff',
  '.tif',
  '.svg',
  '.heic',
]);

const VALID_TARGETS = new Set<ImageTargetFormat>([
  'jpg',
  'jpeg',
  'jfif',
  'png',
  'webp',
  'avif',
  'ico',
  'tiff',
  'gif',
]);

function parseIcoSizes(raw: unknown): number[] {
  if (typeof raw !== 'string' || !raw.trim()) return [16, 32, 48, 256];
  const sizes = raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= 16 && n <= 256);
  if (sizes.length === 0) {
    throw new PixyError('Invalid --sizes for .ico. Provide comma-separated integers between 16 and 256.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  return Array.from(new Set(sizes)).sort((a, b) => a - b);
}

async function convertSingleImage(
  sharp: typeof import('sharp').default,
  inputFile: string,
  outputFile: string,
  opts: { to: ImageTargetFormat; quality: number; bg: string; sizes: number[] },
  warn: (msg: string) => void
): Promise<{ input: string; output: string; format: ImageTargetFormat; bytes: number }> {
  assertNotInput(inputFile, outputFile);
  const meta = await sharp(inputFile).metadata();
  const pages = meta.pages ?? 1;
  const animated = pages > 1 && (meta.format === 'gif' || meta.format === 'webp') && (opts.to === 'gif' || opts.to === 'webp');
  if (pages > 1 && !animated) {
    warn(`${path.basename(inputFile)} has ${pages} frames or pages; only the first was converted.`);
  }
  if (opts.to === 'ico') {
    const frames = await Promise.all(
      opts.sizes.map(async (size) => {
        const png = await sharp(inputFile)
          .autoOrient()
          .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
          .png()
          .toBuffer();
        return { width: size, height: size, png };
      })
    );
    const icoBuf = packIco(frames);
    await fs.mkdir(path.dirname(outputFile), { recursive: true });
    await fs.writeFile(outputFile, icoBuf);
    return {
      input: path.resolve(inputFile),
      output: path.resolve(outputFile),
      format: opts.to,
      bytes: icoBuf.length,
    };
  }

  let pipeline = sharp(inputFile, { animated }).autoOrient();
  if (opts.to === 'jpg' || opts.to === 'jpeg' || opts.to === 'jfif') {
    pipeline = pipeline.flatten({ background: opts.bg }).jpeg({ quality: opts.quality, mozjpeg: true });
  } else if (opts.to === 'png') {
    pipeline = pipeline.png({ compressionLevel: 8 });
  } else if (opts.to === 'webp') {
    pipeline = pipeline.webp({ quality: opts.quality });
  } else if (opts.to === 'avif') {
    pipeline = pipeline.avif({ quality: opts.quality });
  } else if (opts.to === 'tiff') {
    pipeline = pipeline.tiff({ quality: opts.quality });
  } else if (opts.to === 'gif') {
    pipeline = pipeline.gif();
  }

  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  const info = await pipeline.toFile(outputFile);
  return {
    input: path.resolve(inputFile),
    output: path.resolve(outputFile),
    format: opts.to,
    bytes: info.size,
  };
}

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  const to = String(args.to ?? '').trim().toLowerCase() as ImageTargetFormat;
  if (!rawInput || !to) {
    throw new PixyError('Missing required arguments: inputPath and --to <format>.', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  if (!VALID_TARGETS.has(to)) {
    throw new PixyError(
      `Invalid --to format "${to}". Expected: jpg, jpeg, jfif, png, webp, avif, ico, tiff, gif.`,
      { code: 'INVALID_OPTION', exitCode: ExitCode.INPUT_ERROR }
    );
  }

  const quality = args.quality !== undefined ? Number(args.quality) : 90;
  if (!Number.isFinite(quality) || quality < 1 || quality > 100) {
    throw new PixyError('Quality must be a number between 1 and 100.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const bg = typeof args.bg === 'string' && args.bg.trim() ? args.bg.trim() : '#ffffff';
  const sizes = parseIcoSizes(args.sizes);
  const inputPath = path.resolve(cleanPath(rawInput));

  let stat;
  try {
    stat = await fs.stat(inputPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new PixyError(`Input path not found: ${inputPath}`, {
        code: 'INPUT_NOT_FOUND',
        exitCode: ExitCode.INPUT_ERROR,
        cause: err,
      });
    }
    throw err;
  }

  const { default: sharp } = await import('sharp');

  if (stat.isFile()) {
    const canonical = { jpg: 'jpeg', jfif: 'jpeg' }[to as string] ?? to;
    chooseImageFormat({ output: args.output, requested: canonical, fallback: canonical, supported: ['jpeg', 'png', 'webp', 'avif', 'ico', 'tiff', 'gif'] });
    const defaultFilename = `${path.parse(inputPath).name}.${to}`;
    const outPath = await resolveFileOutput({
      inputPath,
      domain: 'img',
      action: 'convert',
      defaultFilename,
      explicitOutput: typeof args.output === 'string' ? args.output : undefined,
      noClobber: ctx.noClobber,
      allowStdout: false,
    });
    const converted = await convertSingleImage(sharp, inputPath, outPath, { to, quality, bg, sizes }, ctx.warn);
    return {
      data: {
        format: to,
        count: 1,
        files: [converted],
        output: converted.output,
      },
      text: `Converted -> ${converted.output} (${converted.bytes} bytes)`,
    };
  }

  if (stat.isDirectory()) {
    const entries = await fs.readdir(inputPath, { withFileTypes: true });
    const files = entries
      .filter((e) => e.isFile() && SUPPORTED_INPUT_EXTS.has(path.extname(e.name).toLowerCase()))
      .map((e) => path.join(inputPath, e.name));

    if (files.length === 0) {
      throw new PixyError(`No supported image files found in ${inputPath}`, {
        code: 'NO_IMAGES_FOUND',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }

    const explicitOut = typeof args.output === 'string' ? cleanPath(args.output).trim() : undefined;
    if (explicitOut === '-') {
      throw new PixyError('Stdout ("-") is not supported for binary directory outputs.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const outDir = explicitOut
      ? path.resolve(explicitOut)
      : getDefaultOutputDir(inputPath, true, 'img', 'convert');
    await fs.mkdir(outDir, { recursive: true });

    const nameOutput = createBatchNamer(files);
    const results: { input: string; output: string; format: ImageTargetFormat; bytes: number }[] = [];
    const failed: { file: string; error: string }[] = [];
    for (const file of files) {
      ctx.signal?.throwIfAborted();
      const targetName = `${path.parse(file).name}.${to}`;
      try {
        const outFile = explicitOut ? nameOutput(outDir, targetName) : await getAvailableOutputPath(outDir, targetName);
        if (explicitOut) await assertWritable(outFile, ctx.noClobber);
        results.push(await convertSingleImage(sharp, file, outFile, { to, quality, bg, sizes }, ctx.warn));
      } catch (err) {
        failed.push({ file, error: err instanceof Error ? err.message : String(err) });
      }
    }
    reportBatchFailures(failed, results.length, ctx.warn);

    return {
      data: {
        format: to,
        count: results.length,
        outputDir: outDir,
        files: results,
        failed,
      },
      text: [
        `Converted ${results.length} image(s) to ${to} in ${outDir}`,
        ...failed.map((item) => ` - failed: ${item.file}: ${item.error}`),
      ].join('\n'),
    };
  }

  throw new PixyError(`Unsupported input path: ${inputPath}`, {
    code: 'INVALID_INPUT',
    exitCode: ExitCode.INPUT_ERROR,
  });
};
