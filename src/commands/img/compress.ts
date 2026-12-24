import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { createBatchNamer, getAvailableOutputPath, getDefaultOutputDir, resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';

export type CompressFormat = 'webp' | 'avif' | 'original';

const SUPPORTED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.jfif', '.heic', '.webp', '.avif', '.gif']);

function isSupportedImage(filename: string): boolean {
  return SUPPORTED_EXTENSIONS.has(path.extname(filename).toLowerCase());
}

export interface CompressedFileSummary {
  input: string;
  output: string;
  inputBytes: number;
  outputBytes: number;
  savedBytes: number;
  savedPercent: number;
}

async function compressSingleFile(
  inputFilePath: string,
  outputFilePath: string,
  options: { quality: number; colors?: number; format: CompressFormat }
): Promise<CompressedFileSummary> {
  const inputStat = await fs.stat(inputFilePath);
  const ext = path.extname(inputFilePath).toLowerCase();
  const isGif = ext === '.gif';
  const preserveOriginal =
    options.format === 'original' && ['.jpg', '.jpeg', '.png', '.webp', '.avif'].includes(ext);
  const fallbackFormat = options.format === 'original' ? 'webp' : options.format;
  const outputExt = isGif ? '.gif' : preserveOriginal ? ext : `.${fallbackFormat}`;

  if (isGif) {
    const colours =
      options.colors !== undefined
        ? Math.max(2, Math.min(256, options.colors))
        : Math.max(2, Math.min(256, Math.round((options.quality / 100) * 240 + 16)));
    const interFrameMaxError = Math.max(0, Math.min(32, Math.round((100 - options.quality) * 0.32)));

    await sharp(inputFilePath, { animated: true })
      .gif({
        colours,
        effort: 7,
        interFrameMaxError,
        dither: 1.0,
      })
      .toFile(outputFilePath);
  } else if (outputExt === '.png') {
    await sharp(inputFilePath).autoOrient().png({ compressionLevel: 8, effort: 8 }).toFile(outputFilePath);
  } else if (outputExt === '.jpg' || outputExt === '.jpeg') {
    await sharp(inputFilePath).autoOrient().jpeg({ quality: options.quality, mozjpeg: true }).toFile(outputFilePath);
  } else if (outputExt === '.avif') {
    await sharp(inputFilePath).autoOrient().avif({ quality: options.quality, effort: 4 }).toFile(outputFilePath);
  } else {
    await sharp(inputFilePath)
      .autoOrient()
      .webp({ quality: options.quality, effort: 6 })
      .toFile(outputFilePath);
  }

  const outputStat = await fs.stat(outputFilePath);
  const savedBytes = inputStat.size - outputStat.size;
  const savedPercent =
    inputStat.size > 0 ? Math.round((savedBytes / inputStat.size) * 1000) / 10 : 0;

  return {
    input: path.resolve(inputFilePath),
    output: path.resolve(outputFilePath),
    inputBytes: inputStat.size,
    outputBytes: outputStat.size,
    savedBytes,
    savedPercent,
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

  const format = (typeof args.format === 'string' ? args.format : 'webp') as CompressFormat;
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
      const filePath = path.join(inputPath, entry.name);
      const ext = path.extname(entry.name).toLowerCase();
      const isGif = ext === '.gif';
      const preserveOriginal =
        format === 'original' && ['.jpg', '.jpeg', '.png', '.webp', '.avif'].includes(ext);
      const fallbackFormat = format === 'original' ? 'webp' : format;
      const outExt = isGif ? '.gif' : preserveOriginal ? ext : `.${fallbackFormat}`;
      const defaultName = `${path.parse(entry.name).name}${outExt}`;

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
        succeeded.push(await compressSingleFile(filePath, outPath, { quality, colors, format }));
      } catch (err) {
        failed.push({ file: filePath, error: err instanceof Error ? err.message : String(err) });
      }
    }
  } else {
    if (!isSupportedImage(inputPath)) {
      throw new PixyError(
        `Unsupported image format. Supported: ${Array.from(SUPPORTED_EXTENSIONS).join(', ')}`,
        { code: 'UNSUPPORTED_FORMAT', exitCode: ExitCode.INPUT_ERROR }
      );
    }

    const ext = path.extname(inputPath).toLowerCase();
    const isGif = ext === '.gif';
    const preserveOriginal =
      format === 'original' && ['.jpg', '.jpeg', '.png', '.webp', '.avif'].includes(ext);
    const fallbackFormat = format === 'original' ? 'webp' : format;
    const outExt = isGif ? '.gif' : preserveOriginal ? ext : `.${fallbackFormat}`;
    const defaultName = `${path.parse(inputPath).name}${outExt}`;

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
    succeeded.push(await compressSingleFile(inputPath, outPath, { quality, colors, format }));
  }

  const totalInputBytes = succeeded.reduce((s, f) => s + f.inputBytes, 0);
  const totalOutputBytes = succeeded.reduce((s, f) => s + f.outputBytes, 0);
  const totalSavedBytes = totalInputBytes - totalOutputBytes;

  const lines: string[] = [];
  if (succeeded.length > 0) {
    lines.push(`Compressed ${succeeded.length} file(s):`);
    for (const item of succeeded) {
      lines.push(
        ` - ${item.output} (${item.inputBytes} -> ${item.outputBytes} bytes, ${item.savedPercent}% saved)`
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
