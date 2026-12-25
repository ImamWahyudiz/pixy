import fs from 'node:fs/promises';
import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath, decodeText, writeOutputBuffer } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { mapValues, parseDelimiter } from '../../lib/structured-data.js';
import { detectCsvDelimiter, parseCsv } from '../../lib/csv.js';
import { isRawNumber, parseJsonText } from '../../lib/lossless-json.js';
import { buildXlsx, type XlsxCellValue, type XlsxSheetInput } from '../../lib/xlsx-writer.js';

function normalizeCell(val: unknown): XlsxCellValue {
  if (val === null || val === undefined) return null;
  // Excel keeps 15 digits of a number, so a longer ID has to be stored as text
  if (typeof val === 'number' && Number.isInteger(val) && Math.abs(val) >= 1e15) return String(val);
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'string') return val;
  return JSON.stringify(val);
}

function coerceCsvCell(raw: string): XlsxCellValue {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n) && String(n) === trimmed && trimmed.replace(/\D/g, '').length <= 15) return n;
  }
  return raw;
}

function jsonValueToRows(val: unknown, sourceLabel: string): XlsxCellValue[][] {
  if (!Array.isArray(val)) {
    throw new PixyError(`JSON data in "${sourceLabel}" must be an array of objects or array of rows.`, {
      code: 'INVALID_JSON_SHAPE',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  if (val.length === 0) return [];
  if (Array.isArray(val[0])) {
    return (val as unknown[][]).map((row) => row.map(normalizeCell));
  }
  if (typeof val[0] === 'object' && val[0] !== null) {
    const headers = Array.from(
      new Set(val.flatMap((row) => (row && typeof row === 'object' ? Object.keys(row as object) : [])))
    );
    return [
      headers,
      ...val.map((row) =>
        headers.map((h) => normalizeCell((row as Record<string, unknown>)?.[h]))
      ),
    ];
  }
  return val.map((item) => [normalizeCell(item)]);
}

function parseInputToSheets(
  rawText: string,
  filePath: string,
  opts: { delimiter?: string; sheetNameOverride?: string }
): XlsxSheetInput[] {
  const ext = path.extname(filePath).toLowerCase();
  const baseName = opts.sheetNameOverride || path.parse(filePath).name;

  if (ext === '.csv' || ext === '.tsv') {
    const delimiter = opts.delimiter ?? (ext === '.tsv' ? '\t' : detectCsvDelimiter(rawText));
    let rows: string[][];
    try {
      rows = parseCsv(rawText, { delimiter });
    } catch (err) {
      throw new PixyError(`Invalid CSV in ${filePath}: ${err instanceof Error ? err.message : String(err)}`, {
        code: 'PARSE_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
        cause: err,
      });
    }
    return [{ name: baseName, rows: rows.map((r, i) => (i === 0 ? r : r.map(coerceCsvCell))) }];
  }

  if (ext === '.json') {
    let parsed: unknown;
    try {
      parsed = mapValues(parseJsonText(rawText, 'exact-integers').value, (leaf) => (isRawNumber(leaf) ? leaf.rawJSON : leaf));
    } catch (err) {
      throw new PixyError(`Invalid JSON in ${filePath}: ${err instanceof Error ? err.message : String(err)}`, {
        code: 'PARSE_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
        cause: err,
      });
    }

    if (Array.isArray(parsed)) {
      return [{ name: baseName, rows: jsonValueToRows(parsed, filePath) }];
    }
    if (parsed && typeof parsed === 'object') {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length === 0) {
        throw new PixyError(`JSON object in ${filePath} has no sheets.`, {
          code: 'INVALID_JSON_SHAPE',
          exitCode: ExitCode.INPUT_ERROR,
        });
      }
      return entries.map(([name, value]) => ({
        name,
        rows: jsonValueToRows(value, `${filePath}#${name}`),
      }));
    }
  }

  throw new PixyError(`Unsupported input extension "${ext}". Supported: .csv, .tsv, .json`, {
    code: 'UNSUPPORTED_FORMAT',
    exitCode: ExitCode.INPUT_ERROR,
  });
}

export const handler: ToolHandler = async (args, ctx) => {
  const rawInputs = Array.isArray(args.inputs)
    ? args.inputs.map((v) => String(v ?? '').trim()).filter(Boolean)
    : typeof args.inputs === 'string' && args.inputs.trim()
      ? [args.inputs.trim()]
      : [];

  if (rawInputs.length === 0) {
    throw new PixyError('Missing required argument: inputs (one or more .csv or .json files).', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const delimiter = parseDelimiter(args.delimiter);
  const sheetNameOverride =
    typeof args.sheetName === 'string' && args.sheetName.trim() ? args.sheetName.trim() : undefined;

  const sheets: XlsxSheetInput[] = [];
  const resolvedInputs: string[] = [];

  for (let i = 0; i < rawInputs.length; i++) {
    const absPath = path.resolve(cleanPath(rawInputs[i]));
    let text: string;
    try {
      text = decodeText(await fs.readFile(absPath));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new PixyError(`Input file not found: ${absPath}`, {
          code: 'INPUT_NOT_FOUND',
          exitCode: ExitCode.INPUT_ERROR,
          cause: err,
        });
      }
      throw err;
    }
    resolvedInputs.push(absPath);
    const parsedSheets = parseInputToSheets(text, absPath, {
      delimiter,
      sheetNameOverride: rawInputs.length === 1 ? sheetNameOverride : undefined,
    });
    sheets.push(...parsedSheets);
  }

  const xlsxBuf = buildXlsx(sheets, {
    freezeHeader: !args.noFreeze,
    autoFilter: !args.noFilter,
  });

  const firstInput = resolvedInputs[0];
  const outPath = await resolveFileOutput({
    inputPath: firstInput,
    domain: 'doc',
    action: 'xlsx-create',
    defaultFilename: `${path.parse(firstInput).name}.xlsx`,
    explicitOutput: typeof args.output === 'string' ? args.output : undefined,
    noClobber: ctx.noClobber,
    allowStdout: false,
  });

  const savedPath = await writeOutputBuffer(outPath, xlsxBuf, ctx.noClobber);

  return {
    data: {
      inputs: resolvedInputs,
      output: savedPath,
      sheetCount: sheets.length,
      sheets: sheets.map((s) => ({ name: s.name, rowCount: s.rows.length })),
      bytes: xlsxBuf.length,
    },
    text: `Created XLSX (${sheets.length} sheet(s)) -> ${savedPath}`,
  };
};
