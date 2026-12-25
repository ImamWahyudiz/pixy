import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath, readInputText, writeOutputText } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { detectDataFormat, type DataFormat } from '../../lib/data-format.js';
import { parseDelimiter, parseStructuredData, serializeData } from '../../lib/structured-data.js';

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  const to = String(args.to ?? '').trim().toLowerCase() as DataFormat;
  if (!rawInput || !to) {
    throw new PixyError('Missing required arguments: inputPath and --to <format>.', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  if (!['json', 'yaml', 'toml', 'csv', 'xml'].includes(to)) {
    throw new PixyError(`Invalid --to format "${to}". Expected: json, yaml, toml, csv, xml.`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const rawText = await readInputText(rawInput);
  const from = detectDataFormat(rawInput, rawText, typeof args.from === 'string' ? args.from : 'auto');
  const delimiter = parseDelimiter(args.delimiter);
  const parsed = parseStructuredData(rawText, from, { delimiter, exactIntegers: true });
  const writesTsv = typeof args.output === 'string' && /\.tsv$/i.test(cleanPath(args.output));
  const outputText = serializeData(parsed, to, {
    delimiter: delimiter ?? (writesTsv ? '\t' : ','),
    compact: Boolean(args.compact),
    warn: ctx.warn,
  });

  let savedPath: string | null = null;
  let wroteStdout = false;
  if (typeof args.output === 'string') {
    const baseName = rawInput === '-' ? 'data' : path.parse(rawInput).name;
    const outPath = await resolveFileOutput({
      inputPath: rawInput,
      domain: 'data',
      action: 'convert',
      defaultFilename: `${baseName}.${to}`,
      explicitOutput: args.output,
      noClobber: ctx.noClobber,
    });
    wroteStdout = outPath === '-';
    savedPath = await writeOutputText(outPath, outputText, ctx.noClobber);
  }

  return {
    data: {
      input: rawInput === '-' ? 'stdin' : path.resolve(rawInput),
      from,
      to,
      output: savedPath ?? (wroteStdout ? 'stdout' : null),
      content: savedPath || wroteStdout ? undefined : outputText,
    },
    text: wroteStdout ? '' : savedPath ? `Converted ${from} -> ${to}: ${savedPath}` : outputText,
  };
};
