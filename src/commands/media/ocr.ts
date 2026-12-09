import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath, writeOutputText } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ensurePackInstalled, resolvePackPackageEntry, validateOcrLang } from '../../core/packs.js';
import { ToolHandler } from '../../core/types.js';

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const packDir = await ensurePackInstalled('ocr', ctx);
  const inputPath = path.resolve(cleanPath(rawInput));
  const lang = validateOcrLang(typeof args.lang === 'string' ? args.lang : 'eng');
  const tessdataDir = path.join(packDir, 'tessdata');
  for (const code of lang.split('+').filter(Boolean)) {
    const trainedDataPath = path.join(tessdataDir, `${code}.traineddata`);
    try {
      await fs.access(trainedDataPath);
    } catch {
      throw new PixyError(`OCR language data "${code}.traineddata" is not installed.`, {
        code: 'OCR_LANG_NOT_INSTALLED',
        exitCode: ExitCode.MISSING_PACK,
        hint: `Run: pixy pack install ocr --lang ${code}`,
      });
    }
  }

  const tesseractEntry = resolvePackPackageEntry(packDir, 'tesseract.js');
  type CreateWorkerFn = (langs: string, oem?: number, opts?: Record<string, unknown>) => Promise<{
    recognize(image: string): Promise<{ data: { text: string; confidence: number } }>;
    terminate(): Promise<void>;
  }>;
  const tessMod = (await import(pathToFileURL(tesseractEntry).href)) as {
    createWorker?: CreateWorkerFn;
    default?: { createWorker?: CreateWorkerFn };
  };
  const createWorker = tessMod.createWorker ?? tessMod.default?.createWorker;
  if (!createWorker) {
    throw new PixyError('Failed to load tesseract.js createWorker from ocr pack.', {
      code: 'PACK_LOAD_FAILED',
      exitCode: ExitCode.INTERNAL_ERROR,
      hint: 'Reinstall with: pixy pack install ocr',
    });
  }

  const worker = await createWorker(lang, 1, {
    langPath: tessdataDir,
    cacheMethod: 'none',
    gzip: false,
  });

  try {
    const res = await worker.recognize(inputPath);
    const extracted = res.data.text;

    let savedPath: string | null = null;
    let wroteStdout = false;
    if (typeof args.output === 'string') {
      const outPath = await resolveFileOutput({
        inputPath,
        domain: 'media',
        action: 'ocr',
        defaultFilename: `${path.parse(inputPath).name}.txt`,
        explicitOutput: args.output,
        noClobber: ctx.noClobber,
      });
      wroteStdout = outPath === '-';
      savedPath = await writeOutputText(outPath, extracted, ctx.noClobber);
    }

    return {
      data: {
        input: inputPath,
        lang,
        confidence: res.data.confidence,
        output: savedPath ?? (wroteStdout ? 'stdout' : null),
        text: savedPath || wroteStdout ? undefined : extracted,
      },
      text: wroteStdout ? '' : savedPath ? `OCR saved to ${savedPath}` : extracted,
    };
  } finally {
    await worker.terminate();
  }
};
