import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { assertWritable, getDefaultOutputDir } from '../../core/output.js';
import { ensurePackInstalled, resolvePackPackageEntry } from '../../core/packs.js';
import { ToolHandler } from '../../core/types.js';
import { parsePageSelection } from './pdf-extract.js';

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const packDir = await ensurePackInstalled('pdf-render', ctx);
  const pdfiumEntry = resolvePackPackageEntry(packDir, '@hyzyla/pdfium');

  const inputPath = path.resolve(cleanPath(rawInput));
  const explicitOut = typeof args.output === 'string' ? cleanPath(args.output).trim() : undefined;
  if (explicitOut === '-') {
    throw new PixyError('Stdout ("-") is not supported for directory outputs. Provide a directory path.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  const scale = args.scale !== undefined ? Number(args.scale) : 2;
  const format = typeof args.format === 'string' ? args.format : 'png';
  const outDir = explicitOut
    ? path.resolve(explicitOut)
    : getDefaultOutputDir(inputPath, false, 'doc', 'pdf-render');
  await fs.mkdir(outDir, { recursive: true });

  type PdfiumApi = { init(): Promise<{ loadDocument(buf: Uint8Array): Promise<any>; destroy(): void }> };
  const pdfiumMod = (await import(pathToFileURL(pdfiumEntry).href)) as {
    PDFiumLibrary?: PdfiumApi;
    default?: { PDFiumLibrary?: PdfiumApi };
  };
  const PDFiumLibrary = pdfiumMod.PDFiumLibrary ?? pdfiumMod.default?.PDFiumLibrary;
  if (!PDFiumLibrary) {
    throw new PixyError('Failed to load PDFiumLibrary from pdf-render pack.', {
      code: 'PACK_LOAD_FAILED',
      exitCode: ExitCode.INTERNAL_ERROR,
      hint: 'Reinstall with: pixy pack install pdf-render',
    });
  }

  const lib = await PDFiumLibrary.init();
  const buf = await fs.readFile(inputPath);
  const doc = await lib.loadDocument(new Uint8Array(buf));

  try {
    const pageCount = doc.getPageCount();
    const selected = parsePageSelection(typeof args.pages === 'string' ? args.pages : undefined, pageCount);
    const baseName = path.parse(inputPath).name;
    const files: { page: number; path: string; width: number; height: number }[] = [];

    for (const pageNum of selected) {
      const page = doc.getPage(pageNum - 1);
      const rendered = await page.render({ scale, render: 'bitmap' });
      const target = path.join(outDir, `${baseName}_page_${pageNum}.${format}`);
      await assertWritable(target, ctx.noClobber);
      let pipeline = sharp(Buffer.from(rendered.data), {
        raw: { width: rendered.width, height: rendered.height, channels: 4 },
      });
      pipeline = format === 'webp' ? pipeline.webp({ quality: 90 }) : pipeline.png({ compressionLevel: 8 });
      await pipeline.toFile(target);
      files.push({ page: pageNum, path: target, width: rendered.width, height: rendered.height });
    }

    return {
      data: { input: inputPath, outputDir: outDir, pageCount, files },
      text: [`Rendered ${files.length} PDF page(s) to ${outDir}:`, ...files.map((f) => ` - ${f.path}`)].join('\n'),
    };
  } finally {
    doc.destroy();
    lib.destroy();
  }
};
