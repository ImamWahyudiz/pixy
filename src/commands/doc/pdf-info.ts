import fs from 'node:fs/promises';
import path from 'node:path';
import { getDocumentProxy, getMeta, extractText, extractOutline } from 'unpdf';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { ToolHandler } from '../../core/types.js';

export const handler: ToolHandler = async (args) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const inputPath = path.resolve(cleanPath(rawInput));
  const bytes = await fs.readFile(inputPath);
  const pdf = await getDocumentProxy(new Uint8Array(bytes));

  try {
    const [meta, textRes, outline] = await Promise.all([
      getMeta(pdf, { parseDates: true }),
      extractText(pdf, { mergePages: false }),
      extractOutline(pdf).catch(() => []),
    ]);

    const pages = textRes.text;
    let textPages = 0;
    let scannedPages = 0;
    for (const pageText of pages) {
      if (pageText.trim().length > 0) textPages++;
      else scannedPages++;
    }

    const data = {
      path: inputPath,
      sizeBytes: bytes.length,
      numPages: pdf.numPages,
      textPages,
      scannedPages,
      info: meta.info,
      outlineCount: outline.length,
      outline: outline.slice(0, 50),
    };

    const text = [
      `PDF: ${inputPath} (${bytes.length} bytes)`,
      `Pages: ${pdf.numPages} (text: ${textPages}, scanned/empty: ${scannedPages})`,
      `Title: ${meta.info.Title ?? 'none'} | Author: ${meta.info.Author ?? 'none'} | PDF v${meta.info.PDFFormatVersion}`,
      `Outline entries: ${outline.length}`,
    ].join('\n');

    return { data, text };
  } finally {
    await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
  }
};
