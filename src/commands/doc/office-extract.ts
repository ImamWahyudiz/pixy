import fs from 'node:fs/promises';
import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath, writeOutputText } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { stringifyCsv } from '../../lib/csv.js';
import { extractDocxMarkdown, extractPptxMarkdown, extractXlsx } from '../../lib/ooxml.js';

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const inputPath = path.resolve(cleanPath(rawInput));
  const ext = path.extname(inputPath).toLowerCase();
  const buf = await fs.readFile(inputPath);

  if (ext === '.docx') {
    const format = typeof args.format === 'string' ? args.format : 'auto';
    if (format !== 'auto' && format !== 'markdown') {
      throw new PixyError(`Unsupported --format "${format}" for .docx (expected: auto, markdown).`, {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const res = extractDocxMarkdown(buf);
    let savedPath: string | null = null;
    let wroteStdout = false;
    if (typeof args.output === 'string') {
      const outPath = await resolveFileOutput({
        inputPath,
        domain: 'doc',
        action: 'office-extract',
        defaultFilename: `${path.parse(inputPath).name}.md`,
        explicitOutput: args.output,
        noClobber: ctx.noClobber,
      });
      wroteStdout = outPath === '-';
      savedPath = await writeOutputText(outPath, res.markdown, ctx.noClobber);
    }

    return {
      data: {
        input: inputPath,
        kind: 'docx',
        paragraphs: res.paragraphs,
        tables: res.tables,
        output: savedPath ?? (wroteStdout ? 'stdout' : null),
        markdown: savedPath || wroteStdout ? undefined : res.markdown,
      },
      text: wroteStdout ? '' : savedPath ? `Extracted DOCX -> ${savedPath}` : res.markdown,
    };
  }

  if (ext === '.xlsx') {
    const sheetArg = typeof args.sheet === 'string' ? args.sheet : undefined;
    const format = typeof args.format === 'string' ? args.format : 'auto';
    if (!['auto', 'json', 'csv'].includes(format)) {
      throw new PixyError(`Unsupported --format "${format}" for .xlsx (expected: auto, json, csv).`, {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const res = extractXlsx(buf, { sheet: sheetArg });

    let renderedText = '';
    let outExt = '.json';
    if (format === 'csv') {
      outExt = '.csv';
      const firstSheet = res.sheets[0];
      if (res.sheets.length > 1 && firstSheet) {
        ctx.warn(
          `CSV format exports only the first sheet ("${firstSheet.name}") out of ${res.sheets.length} sheets. Pass --sheet <nameOrIndex> to select another.`
        );
      }
      renderedText = firstSheet ? stringifyCsv(firstSheet.rows) : '';
    } else {
      renderedText = JSON.stringify(res, null, 2) + '\n';
    }

    let savedPath: string | null = null;
    let wroteStdout = false;
    if (typeof args.output === 'string') {
      const outPath = await resolveFileOutput({
        inputPath,
        domain: 'doc',
        action: 'office-extract',
        defaultFilename: `${path.parse(inputPath).name}${outExt}`,
        explicitOutput: args.output,
        noClobber: ctx.noClobber,
      });
      wroteStdout = outPath === '-';
      savedPath = await writeOutputText(outPath, renderedText, ctx.noClobber);
    }

    return {
      data: {
        input: inputPath,
        kind: 'xlsx',
        sheetNames: res.sheetNames,
        sheets: res.sheets,
        output: savedPath ?? (wroteStdout ? 'stdout' : null),
      },
      text: wroteStdout ? '' : savedPath ? `Extracted XLSX -> ${savedPath}` : renderedText,
    };
  }

  if (ext === '.pptx') {
    const format = typeof args.format === 'string' ? args.format : 'auto';
    if (!['auto', 'markdown', 'json'].includes(format)) {
      throw new PixyError(`Unsupported --format "${format}" for .pptx (expected: auto, markdown, json).`, {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const res = extractPptxMarkdown(buf);
    const outExt = format === 'json' ? '.json' : '.md';
    const renderedText =
      format === 'json'
        ? JSON.stringify({ slideCount: res.slideCount, notesCount: res.notesCount, slides: res.slides }, null, 2) + '\n'
        : res.markdown;

    let savedPath: string | null = null;
    let wroteStdout = false;
    if (typeof args.output === 'string') {
      const outPath = await resolveFileOutput({
        inputPath,
        domain: 'doc',
        action: 'office-extract',
        defaultFilename: `${path.parse(inputPath).name}${outExt}`,
        explicitOutput: args.output,
        noClobber: ctx.noClobber,
      });
      wroteStdout = outPath === '-';
      savedPath = await writeOutputText(outPath, renderedText, ctx.noClobber);
    }

    return {
      data: {
        input: inputPath,
        kind: 'pptx',
        slideCount: res.slideCount,
        notesCount: res.notesCount,
        slides: res.slides,
        output: savedPath ?? (wroteStdout ? 'stdout' : null),
        markdown: savedPath || wroteStdout || format === 'json' ? undefined : res.markdown,
      },
      text: wroteStdout ? '' : savedPath ? `Extracted PPTX -> ${savedPath}` : renderedText,
    };
  }

  throw new PixyError(`Unsupported office extension "${ext}". Supported: .docx, .xlsx, .pptx`, {
    code: 'UNSUPPORTED_FORMAT',
    exitCode: ExitCode.INPUT_ERROR,
  });
};
