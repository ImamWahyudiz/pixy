import path from 'node:path';
import { buildXml, parseXml } from '../../lib/xml.js';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import YAML from 'yaml';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText, writeOutputText } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { csvRowsToObjects, parseCsv, stringifyCsv } from '../../lib/csv.js';

export type DataFormat = 'json' | 'yaml' | 'toml' | 'csv' | 'xml';

export function detectDataFormat(filePath: string, raw: string, explicit?: string): DataFormat {
  if (explicit && explicit !== 'auto') {
    if (['json', 'yaml', 'toml', 'csv', 'xml'].includes(explicit)) {
      return explicit as DataFormat;
    }
    throw new PixyError(`Unsupported format "${explicit}".`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json') return 'json';
  if (ext === '.yaml' || ext === '.yml') return 'yaml';
  if (ext === '.toml') return 'toml';
  if (ext === '.csv') return 'csv';
  if (ext === '.xml') return 'xml';

  const trimmed = raw.trimStart();
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (lines.length > 0) {
    const hasTomlHeader = lines.some((l) => /^\[[A-Za-z0-9_.-]+\]$/.test(l));
    const hasTomlAssign = lines.some((l) => /^[A-Za-z0-9_.-]+\s*=\s*.+$/.test(l));
    const hasYamlColon = lines.some((l) => /^[A-Za-z0-9_.-]+\s*:\s/.test(l) || /^[A-Za-z0-9_.-]+:$/.test(l));
    if (hasTomlHeader || (hasTomlAssign && !hasYamlColon)) {
      return 'toml';
    }
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
  if (trimmed.startsWith('<')) return 'xml';

  if (lines.length >= 2) {
    const hasYamlColon = lines.some((l) => /^[A-Za-z0-9_.-]+\s*:\s/.test(l) || /^[A-Za-z0-9_.-]+:$/.test(l));
    if (!hasYamlColon) {
      try {
        const rows = parseCsv(trimmed);
        if (rows.length >= 2 && rows[0].length >= 2 && rows.slice(1, 5).every((r) => r.length === rows[0].length)) {
          return 'csv';
        }
      } catch {
        // not valid CSV
      }
    }
  }

  return 'yaml';
}

export function parseStructuredData(raw: string, format: DataFormat, delimiter = ','): unknown {
  try {
    if (format === 'json') return JSON.parse(raw);
    if (format === 'yaml') return YAML.parse(raw);
    if (format === 'toml') return parseToml(raw);
    if (format === 'csv') return csvRowsToObjects(parseCsv(raw, { delimiter }));
    if (format === 'xml') {
      return parseXml(raw);
    }
  } catch (err) {
    throw new PixyError(
      `Failed to parse ${format.toUpperCase()}: ${err instanceof Error ? err.message : String(err)}`,
      { code: 'PARSE_ERROR', exitCode: ExitCode.INPUT_ERROR, cause: err }
    );
  }
  throw new PixyError(`Unsupported input format: ${format}`, {
    code: 'INVALID_OPTION',
    exitCode: ExitCode.INPUT_ERROR,
  });
}

function serializeData(data: unknown, format: DataFormat, opts: { delimiter?: string; compact?: boolean }): string {
  if (format === 'json') {
    return (opts.compact ? JSON.stringify(data) : JSON.stringify(data, null, 2)) + '\n';
  }
  if (format === 'yaml') {
    return YAML.stringify(data);
  }
  if (format === 'toml') {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw new PixyError('TOML root must be a key-value table/object.', {
        code: 'TOML_ROOT_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    return stringifyToml(data as Record<string, unknown>) + '\n';
  }
  if (format === 'csv') {
    if (!Array.isArray(data)) {
      throw new PixyError('CSV output requires an array of objects or array of rows.', {
        code: 'CSV_ROOT_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    if (data.length === 0) return '';
    if (Array.isArray(data[0])) {
      return stringifyCsv(data as (string | number | boolean | null)[][], { delimiter: opts.delimiter });
    }
    const headers = Array.from(
      new Set(data.flatMap((row) => (row && typeof row === 'object' ? Object.keys(row as object) : [])))
    );
    const rows = [
      headers,
      ...data.map((row) =>
        headers.map((h) => {
          const val = (row as Record<string, unknown>)?.[h];
          if (val === null || val === undefined) return '';
          if (typeof val === 'object') return JSON.stringify(val);
          return String(val);
        })
      ),
    ];
    return stringifyCsv(rows, { delimiter: opts.delimiter });
  }
  if (format === 'xml') {
    return buildXml(data, { compact: opts.compact });
  }
  return '';
}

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
  const delimiter = typeof args.delimiter === 'string' ? args.delimiter : ',';
  const parsed = parseStructuredData(rawText, from, delimiter);
  const outputText = serializeData(parsed, to, { delimiter, compact: Boolean(args.compact) });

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
