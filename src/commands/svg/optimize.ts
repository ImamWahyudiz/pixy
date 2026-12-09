import path from 'node:path';
import { optimize, type Config } from 'svgo';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText, writeOutputText } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const svgText = await readInputText(rawInput);
  const inputBytes = Buffer.byteLength(svgText, 'utf8');
  const multipass = !args.noMultipass;
  const floatPrecision = args.precision !== undefined ? Number(args.precision) : undefined;

  const config: Config = {
    multipass,
    ...(floatPrecision !== undefined ? { floatPrecision } : {}),
    plugins: ['preset-default'],
  };

  let optimizedData: string;
  try {
    const res = optimize(svgText, config);
    optimizedData = res.data;
  } catch (err) {
    throw new PixyError(err instanceof Error ? err.message : 'Invalid SVG input.', {
      code: 'SVG_PARSE_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
      cause: err,
    });
  }

  const outputBytes = Buffer.byteLength(optimizedData, 'utf8');
  const savedBytes = inputBytes - outputBytes;
  const savedPercent = inputBytes > 0 ? Math.round((savedBytes / inputBytes) * 1000) / 10 : 0;

  const baseName = rawInput === '-' ? 'stdin' : path.parse(rawInput).name;
  const outPath = await resolveFileOutput({
    inputPath: rawInput,
    domain: 'svg',
    action: 'optimize',
    defaultFilename: `${baseName}.min.svg`,
    explicitOutput: typeof args.output === 'string' ? args.output : undefined,
    noClobber: ctx.noClobber,
  });

  const savedPath = await writeOutputText(outPath, optimizedData, ctx.noClobber);

  return {
    data: {
      input: rawInput === '-' ? 'stdin' : path.resolve(rawInput),
      output: savedPath ?? 'stdout',
      inputBytes,
      outputBytes,
      savedBytes,
      savedPercent,
    },
    text: savedPath
      ? `Optimized SVG: ${savedPath} (${inputBytes} -> ${outputBytes} bytes, ${savedPercent}% saved)`
      : '',
  };
};
