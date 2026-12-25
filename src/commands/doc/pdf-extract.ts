import fs from 'node:fs/promises';
import path from 'node:path';
import { extractImages, extractText, getDocumentProxy, registerImageDecoders } from 'unpdf';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath, writeOutputText } from '../../core/io.js';
import { assertWritable, getDefaultOutputDir, resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';

export function parsePageSelection(spec: string | undefined, maxPages: number): number[] {
  if (!spec || !spec.trim()) {
    return Array.from({ length: maxPages }, (_, i) => i + 1);
  }
  const pages = new Set<number>();
  for (const part of spec.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const range = trimmed.match(/^(\d+)-(\d+)$/);
    if (range) {
      const start = Math.max(1, Number(range[1]));
      const end = Math.min(maxPages, Number(range[2]));
      for (let p = start; p <= end; p++) pages.add(p);
    } else {
      const single = Number(trimmed);
      if (!Number.isInteger(single) || single < 1) {
        throw new PixyError(`Invalid --pages specification: "${spec}"`, {
          code: 'INVALID_OPTION',
          exitCode: ExitCode.INPUT_ERROR,
        });
      }
      if (single <= maxPages) pages.add(single);
    }
  }
  return Array.from(pages).sort((a, b) => a - b);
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
  const bytes = await fs.readFile(inputPath);
  const pdf = await getDocumentProxy(new Uint8Array(bytes));

  try {
    const selectedPages = parsePageSelection(
      typeof args.pages === 'string' ? args.pages : undefined,
      pdf.numPages
    );

    const textRes = await extractText(pdf, { pages: selectedPages, mergePages: false });
    const pageTexts = selectedPages.map((pageNum, idx) => ({
      page: pageNum,
      text: textRes.text[idx] ?? '',
    }));

    const combinedText = pageTexts.map((p) => `--- Page ${p.page} ---\n${p.text}`).join('\n\n');

    let textOutput: string | null = null;
    let wroteStdout = false;
    if (typeof args.output === 'string' && !args.images) {
      const outPath = await resolveFileOutput({
        inputPath,
        domain: 'doc',
        action: 'pdf-extract',
        defaultFilename: `${path.parse(inputPath).name}.txt`,
        explicitOutput: args.output,
        noClobber: ctx.noClobber,
      });
      wroteStdout = outPath === '-';
      textOutput = await writeOutputText(outPath, combinedText + '\n', ctx.noClobber);
    }

    const extractedImages: { page: number; path: string; width: number; height: number }[] = [];
    if (args.images) {
      registerImageDecoders();
      // sharp is only needed to re-encode extracted images (~250 ms to load).
      const { default: sharp } = await import('sharp');
      const imgFormat = typeof args.imageFormat === 'string' ? args.imageFormat : 'png';
      const explicitImgDir = typeof args.output === 'string' ? cleanPath(args.output).trim() : undefined;
      if (explicitImgDir === '-') {
        throw new PixyError('Stdout ("-") is not supported for directory outputs. Provide a directory path.', {
          code: 'INVALID_OPTION',
          exitCode: ExitCode.INPUT_ERROR,
        });
      }
      const imgDir = explicitImgDir
        ? path.resolve(explicitImgDir)
        : getDefaultOutputDir(inputPath, false, 'doc', 'pdf-extract');
      await fs.mkdir(imgDir, { recursive: true });

      const base = path.parse(inputPath).name;
      for (const pageNum of selectedPages) {
        const imgs = await extractImages(pdf, pageNum, { format: 'rgba' });
        for (let i = 0; i < imgs.length; i++) {
          const im = imgs[i];
          const filename = `${base}_p${pageNum}_img${i + 1}.${imgFormat}`;
          const target = path.join(imgDir, filename);
          await assertWritable(target, ctx.noClobber);
          let pipeline = sharp(Buffer.from(im.data), {
            raw: { width: im.width, height: im.height, channels: 4 },
          });
          pipeline =
            imgFormat === 'webp'
              ? pipeline.webp({ quality: 90 })
              : pipeline.png({ compressionLevel: 8 });
          await pipeline.toFile(target);
          extractedImages.push({ page: pageNum, path: target, width: im.width, height: im.height });
        }
      }
    }

    return {
      data: {
        input: inputPath,
        numPages: pdf.numPages,
        pages: pageTexts,
        textOutput: textOutput ?? (wroteStdout ? 'stdout' : null),
        images: extractedImages,
      },
      text: wroteStdout
        ? ''
        : [
            combinedText,
            ...(textOutput ? [`\nSaved text: ${textOutput}`] : []),
            ...(extractedImages.length > 0
              ? [`\nExtracted ${extractedImages.length} image(s):`, ...extractedImages.map((i) => ` - ${i.path}`)]
              : []),
          ].join('\n'),
    };
  } finally {
    await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
  }
};
