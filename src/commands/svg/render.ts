import path from 'node:path';
import sharp from 'sharp';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText } from '../../core/io.js';
import { chooseImageFormat, resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { flattenSvgCss } from '../../lib/svg-flatten.js';

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  let svgText = await readInputText(rawInput);
  if (!args.noFlatten) {
    svgText = flattenSvgCss(svgText);
  }

  const density = args.density !== undefined ? Number(args.density) : 144;
  const format = chooseImageFormat({
    output: args.output,
    requested: typeof args.format === 'string' ? args.format : undefined,
    fallback: 'png',
    supported: ['png', 'webp'],
  });
  if (!['png', 'webp'].includes(format)) {
    throw new PixyError('--format must be png or webp.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  let pipeline = sharp(Buffer.from(svgText, 'utf8'), { density });

  const width = args.width !== undefined ? Number(args.width) : undefined;
  const height = args.height !== undefined ? Number(args.height) : undefined;
  if (width !== undefined || height !== undefined) {
    pipeline = pipeline.resize({ width, height, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
  }

  if (typeof args.bg === 'string') {
    pipeline = pipeline.flatten({ background: args.bg });
  }

  pipeline =
    format === 'webp'
      ? pipeline.webp({ quality: 90, effort: 6 })
      : pipeline.png({ compressionLevel: 8 });

  const baseName = rawInput === '-' ? 'stdin' : path.parse(rawInput).name;
  const outPath = await resolveFileOutput({
    inputPath: rawInput,
    domain: 'svg',
    action: 'render',
    defaultFilename: `${baseName}.${format}`,
    explicitOutput: typeof args.output === 'string' ? args.output : undefined,
    noClobber: ctx.noClobber,
    allowStdout: false,
  });

  const info = await pipeline.toFile(outPath);

  return {
    data: {
      input: rawInput === '-' ? 'stdin' : path.resolve(rawInput),
      output: outPath,
      format: info.format,
      width: info.width,
      height: info.height,
      sizeBytes: info.size,
      flattened: !args.noFlatten,
    },
    text: `Rendered SVG: ${outPath} (${info.width}x${info.height}, ${info.size} bytes)`,
  };
};
