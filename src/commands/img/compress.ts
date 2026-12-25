import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ExitCode, PixyError, reportBatchFailures } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import {
  assertNotInput,
  chooseImageFormat,
  createBatchNamer,
  getAvailableOutputPath,
  getDefaultOutputDir,
  resolveFileOutput,
} from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';

type OutputFormat = 'webp' | 'avif' | 'png' | 'jpeg' | 'gif';
const OUTPUT_FORMATS: readonly OutputFormat[] = ['webp', 'avif', 'png', 'jpeg', 'gif'];

const INPUT_FORMATS: Record<string, OutputFormat | null> = {
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.jfif': 'jpeg',
  '.png': 'png',
  '.webp': 'webp',
  '.avif': 'avif',
  '.gif': 'gif',
  '.heic': null,
};

const extensionOf = (filename: string) => path.extname(filename).toLowerCase();
const isSupportedImage = (filename: string) => extensionOf(filename) in INPUT_FORMATS;

/** GIFs stay GIFs, and "original" keeps the input format where it can be written. */
function defaultTarget(filename: string, format: string): { format: OutputFormat; ext: string } {
  const ext = extensionOf(filename);
  const inputFormat = INPUT_FORMATS[ext];
  if (inputFormat && (inputFormat === 'gif' || format === 'original')) return { format: inputFormat, ext };
  const target = format === 'avif' ? 'avif' : 'webp';
  return { format: target, ext: `.${target}` };
}

export interface CompressedFileSummary {
  input: string;
  output: string;
  inputBytes: number;
  outputBytes: number;
  savedBytes: number;
  savedPercent: number;
  /** True when compressing made the file larger, so the original bytes were copied instead. */
  keptOriginal: boolean;
}

async function compressSingleFile(
  inputFilePath: string,
  outputFilePath: string,
  options: { quality: number; colors?: number; format: OutputFormat },
  warn: (msg: string) => void
): Promise<CompressedFileSummary> {
  assertNotInput(inputFilePath, outputFilePath);
  const { format, quality } = options;
  const original = await fs.readFile(inputFilePath);
  const { pages = 1 } = await sharp(original).metadata();
  const animated = pages > 1 && (format === 'gif' || format === 'webp');
  const name = path.basename(inputFilePath);
  if (pages > 1 && !animated) {
    warn(`${name} is animated; only its first frame was kept because ${format} output is a still image.`);
  }

  let pipeline = sharp(original, { animated }).autoOrient();
  if (format === 'gif') {
    const colours = Math.round(options.colors ?? Math.min(256, (quality / 100) * 240 + 16));
    const interFrameMaxError = Math.min(32, Math.round((100 - quality) * 0.32));
    pipeline = pipeline.gif({ colours, effort: 7, interFrameMaxError, dither: 1.0 });
  } else if (format === 'png') {
    pipeline = pipeline.png({ compressionLevel: 8, effort: 8 });
  } else if (format === 'jpeg') {
    // JPEG has no transparency; without a background it turns black.
    pipeline = pipeline.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true });
  } else if (format === 'avif') {
    pipeline = pipeline.avif({ quality, effort: 4 });
  } else {
    pipeline = pipeline.webp({ quality, effort: 6 });
  }

  let output = await pipeline.toBuffer();
  let keptOriginal = false;
  if (output.length >= original.length) {
    if (INPUT_FORMATS[extensionOf(inputFilePath)] === format) {
      output = original;
      keptOriginal = true;
      warn(`${name} is already smaller than the compressed version; the original was copied unchanged, metadata included.`);
    } else {
      warn(`${name} grew from ${original.length} to ${output.length} bytes as ${format}. Try a lower --quality or --format original.`);
    }
  }
  await fs.writeFile(outputFilePath, output);

  const savedBytes = original.length - output.length;
  return {
    input: path.resolve(inputFilePath),
    output: path.resolve(outputFilePath),
    inputBytes: original.length,
    outputBytes: output.length,
    savedBytes,
    savedPercent: original.length > 0 ? Math.round((savedBytes / original.length) * 1000) / 10 : 0,
    keptOriginal,
  };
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
  const quality = args.quality !== undefined ? Number(args.quality) : 80;
  if (!Number.isFinite(quality) || quality < 1 || quality > 100) {
    throw new PixyError('Quality must be a number between 1 and 100.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  let colors: number | undefined;
  if (args.colors !== undefined) {
    colors = Number(args.colors);
    if (!Number.isFinite(colors) || colors < 2 || colors > 256) {
      throw new PixyError('Colors must be a number between 2 and 256.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
  }

  const format = typeof args.format === 'string' ? args.format : 'webp';
  if (!['webp', 'avif', 'original'].includes(format)) {
    throw new PixyError('Format must be webp, avif, or original.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  let stat;
  try {
    stat = await fs.stat(inputPath);
  } catch (err) {
    throw new PixyError(`Input path not found: ${inputPath}`, {
      code: 'INPUT_NOT_FOUND',
      exitCode: ExitCode.INPUT_ERROR,
      cause: err,
    });
  }

  const explicitOutput = typeof args.output === 'string' ? args.output : undefined;
  if (explicitOutput && cleanPath(explicitOutput).trim() === '-') {
    throw new PixyError('Stdout ("-") is not supported for binary image outputs. Provide a file path.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  const succeeded: CompressedFileSummary[] = [];
  const failed: { file: string; error: string }[] = [];

  if (stat.isDirectory()) {
    const outputDir = explicitOutput
      ? path.resolve(cleanPath(explicitOutput))
      : getDefaultOutputDir(inputPath, true, 'img', 'compress');
    await fs.mkdir(outputDir, { recursive: true });

    const entries = (await fs.readdir(inputPath, { withFileTypes: true })).filter(
      (e) => e.isFile() && isSupportedImage(e.name)
    );
    const nameOutput = createBatchNamer(entries.map((e) => path.join(inputPath, e.name)));
    for (const entry of entries) {
      ctx.signal?.throwIfAborted();
      const filePath = path.join(inputPath, entry.name);
      const target = defaultTarget(entry.name, format);
      const defaultName = `${path.parse(entry.name).name}${target.ext}`;

      try {
        const outPath = explicitOutput
          ? await resolveFileOutput({
              inputPath: filePath,
              domain: 'img',
              action: 'compress',
              defaultFilename: defaultName,
              explicitOutput: nameOutput(outputDir, defaultName),
              noClobber: ctx.noClobber,
            })
          : await getAvailableOutputPath(outputDir, defaultName);

        ctx.log(`Compressing ${filePath} -> ${outPath}`);
        succeeded.push(await compressSingleFile(filePath, outPath, { quality, colors, format: target.format }, ctx.warn));
      } catch (err) {
        failed.push({ file: filePath, error: err instanceof Error ? err.message : String(err) });
      }
    }
  } else {
    if (!isSupportedImage(inputPath)) {
      throw new PixyError(
        `Unsupported image format. Supported: ${Object.keys(INPUT_FORMATS).join(', ')}`,
        { code: 'UNSUPPORTED_FORMAT', exitCode: ExitCode.INPUT_ERROR }
      );
    }

    const target = defaultTarget(inputPath, format);
    const requested = typeof args.format === 'string' && args.format !== 'original' ? target.format : undefined;
    const outputFormat = chooseImageFormat({
      output: explicitOutput,
      requested,
      fallback: target.format,
      supported: OUTPUT_FORMATS,
    });
    const defaultName = `${path.parse(inputPath).name}${target.ext}`;

    const outPath = await resolveFileOutput({
      inputPath,
      domain: 'img',
      action: 'compress',
      defaultFilename: defaultName,
      explicitOutput,
      noClobber: ctx.noClobber,
      allowStdout: false,
    });

    ctx.log(`Compressing ${inputPath} -> ${outPath}`);
    succeeded.push(await compressSingleFile(inputPath, outPath, { quality, colors, format: outputFormat }, ctx.warn));
  }

  reportBatchFailures(failed, succeeded.length, ctx.warn);

  const totalInputBytes = succeeded.reduce((s, f) => s + f.inputBytes, 0);
  const totalOutputBytes = succeeded.reduce((s, f) => s + f.outputBytes, 0);
  const totalSavedBytes = totalInputBytes - totalOutputBytes;

  const lines: string[] = [];
  if (succeeded.length > 0) {
    lines.push(`Compressed ${succeeded.length} file(s):`);
    for (const item of succeeded) {
      lines.push(
        ` - ${item.output} (${item.inputBytes} -> ${item.outputBytes} bytes, ${item.keptOriginal ? 'original kept' : `${item.savedPercent}% saved`})`
      );
    }
  } else if (failed.length === 0) {
    lines.push('No supported images found in the specified path.');
  }
  if (failed.length > 0) {
    lines.push(`Failed ${failed.length} file(s):`);
    for (const f of failed) {
      lines.push(` - ${f.file}: ${f.error}`);
    }
  }

  return {
    data: {
      files: succeeded,
      failed,
      totalInputBytes,
      totalOutputBytes,
      totalSavedBytes,
    },
    text: lines.join('\n'),
  };
};
