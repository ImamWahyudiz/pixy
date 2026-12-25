import fs from 'node:fs/promises';
import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath, decodeText, writeOutputText } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import {
  type BibRecord,
  dedupeBibRecords,
  type DedupeMode,
  parseBibtex,
  parseRis,
} from '../../lib/bib.js';
import { parseDelimiter } from '../../lib/structured-data.js';
import { stringifyCsv } from '../../lib/csv.js';

function detectBibFormat(filePath: string, content: string): 'bib' | 'ris' {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.bib' || ext === '.bibtex') return 'bib';
  if (ext === '.ris') return 'ris';
  if (/^\s*TY\s{1,2}-/m.test(content)) return 'ris';
  return 'bib';
}

export const handler: ToolHandler = async (args, ctx) => {
  const rawInputs = Array.isArray(args.inputs)
    ? args.inputs.map((v) => String(v ?? '').trim()).filter(Boolean)
    : typeof args.inputs === 'string' && args.inputs.trim()
      ? [args.inputs.trim()]
      : [];

  if (rawInputs.length === 0) {
    throw new PixyError('Missing required argument: inputs (one or more .bib or .ris files).', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const format = typeof args.format === 'string' ? args.format.toLowerCase() : 'csv';
  if (format !== 'csv' && format !== 'json') {
    throw new PixyError(`Invalid --format "${format}". Expected: csv or json.`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const dedupeMode = (typeof args.dedupe === 'string' ? args.dedupe.toLowerCase() : 'doi') as DedupeMode;
  if (!['doi', 'doi-title', 'none'].includes(dedupeMode)) {
    throw new PixyError(`Invalid --dedupe "${dedupeMode}". Expected: doi, doi-title, or none.`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const delimiter = parseDelimiter(args.delimiter) ?? ',';
  const allRecords: BibRecord[] = [];
  const resolvedInputs: string[] = [];

  for (const rawInput of rawInputs) {
    const absPath = path.resolve(cleanPath(rawInput));
    let content: string;
    try {
      content = decodeText(await fs.readFile(absPath));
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
    const kind = detectBibFormat(absPath, content);
    const fileLabel = path.basename(absPath);
    const parsed = kind === 'ris' ? parseRis(content, fileLabel) : parseBibtex(content, fileLabel);
    allRecords.push(...parsed);
  }

  const deduped = dedupeBibRecords(allRecords, dedupeMode);

  let renderedText: string;
  if (format === 'json') {
    renderedText = JSON.stringify(deduped.records, null, 2) + '\n';
  } else {
    const headers = [
      'key',
      'type',
      'title',
      'authors',
      'year',
      'venue',
      'doi',
      'url',
      'abstract',
      'keywords',
      'sourceFile',
    ];
    const rows = [
      headers,
      ...deduped.records.map((r) => [
        r.key,
        r.type,
        r.title,
        r.authors,
        r.year,
        r.venue,
        r.doi,
        r.url,
        r.abstract,
        r.keywords,
        r.sourceFile,
      ]),
    ];
    renderedText = stringifyCsv(rows, { delimiter });
  }

  let savedPath: string | null = null;
  let wroteStdout = false;
  if (typeof args.output === 'string') {
    const firstInput = resolvedInputs[0];
    const outPath = await resolveFileOutput({
      inputPath: firstInput,
      domain: 'doc',
      action: 'bib',
      defaultFilename: `${path.parse(firstInput).name}.${format}`,
      explicitOutput: args.output,
      noClobber: ctx.noClobber,
    });
    wroteStdout = outPath === '-';
    savedPath = await writeOutputText(outPath, renderedText, ctx.noClobber);
  }

  return {
    data: {
      inputs: resolvedInputs,
      format,
      dedupeMode,
      totalInput: deduped.totalInput,
      uniqueCount: deduped.uniqueCount,
      duplicatesRemoved: deduped.duplicatesRemoved,
      duplicateDois: deduped.duplicateDois,
      output: savedPath ?? (wroteStdout ? 'stdout' : null),
      records: savedPath || wroteStdout ? undefined : deduped.records,
      content: savedPath || wroteStdout || format === 'json' ? undefined : renderedText,
    },
    text: wroteStdout
      ? ''
      : savedPath
        ? `Exported ${deduped.uniqueCount} unique record(s) (removed ${deduped.duplicatesRemoved} duplicate(s)) -> ${savedPath}`
        : renderedText,
  };
};
