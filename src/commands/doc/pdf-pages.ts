import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { getAvailableOutputPath, getDefaultOutputDir, resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { parsePageSelection } from './pdf-extract.js';

function normalizeInputs(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  return list
    .map((item) => cleanPath(String(item ?? '')).trim())
    .filter(Boolean)
    .map((p) => path.resolve(p));
}

export const handler: ToolHandler = async (args, ctx) => {
  const action = String(args.action ?? '').trim().toLowerCase();
  const inputs = normalizeInputs(args.inputs);

  if (action !== 'merge' && action !== 'split') {
    throw new PixyError(`Unsupported action "${action}". Expected: merge, split.`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  if (action === 'merge') {
    if (inputs.length < 2) {
      throw new PixyError('merge requires at least 2 input PDF files.', {
        code: 'MISSING_ARGUMENT',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }

    const merged = await PDFDocument.create();
    for (const filePath of inputs) {
      const bytes = await fs.readFile(filePath);
      const doc = await PDFDocument.load(bytes);
      const copied = await merged.copyPages(doc, doc.getPageIndices());
      for (const page of copied) {
        merged.addPage(page);
      }
    }

    const outBytes = await merged.save();
    const firstBase = path.parse(inputs[0]).name;
    const outPath = await resolveFileOutput({
      inputPath: inputs[0],
      domain: 'doc',
      action: 'pdf-pages',
      defaultFilename: `${firstBase}_merged.pdf`,
      explicitOutput: typeof args.output === 'string' ? args.output : undefined,
      noClobber: ctx.noClobber,
      allowStdout: false,
    });
    await fs.writeFile(outPath, outBytes);

    return {
      data: {
        action: 'merge',
        inputs,
        output: outPath,
        totalPages: merged.getPageCount(),
        sizeBytes: outBytes.byteLength,
      },
      text: `Merged ${inputs.length} PDFs (${merged.getPageCount()} pages) -> ${outPath}`,
    };
  }

  // action === 'split'
  if (inputs.length !== 1) {
    throw new PixyError('split requires exactly 1 input PDF file.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const inputPath = inputs[0];
  const bytes = await fs.readFile(inputPath);
  const srcDoc = await PDFDocument.load(bytes);
  const totalSourcePages = srcDoc.getPageCount();
  const selectedPages = parsePageSelection(
    typeof args.pages === 'string' ? args.pages : undefined,
    totalSourcePages
  );

  if (selectedPages.length === 0) {
    throw new PixyError(`No matching pages in range "${String(args.pages ?? '')}" (PDF has ${totalSourcePages} pages).`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const base = path.parse(inputPath).name;

  if (args.each) {
    const explicitDir = typeof args.output === 'string' ? cleanPath(args.output).trim() : undefined;
    if (explicitDir === '-') {
      throw new PixyError('Stdout ("-") is not supported for directory outputs. Provide a directory path.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const outDir = explicitDir
      ? path.resolve(explicitDir)
      : getDefaultOutputDir(inputPath, false, 'doc', 'pdf-pages');
    await fs.mkdir(outDir, { recursive: true });

    const outputs: { page: number; path: string; sizeBytes: number }[] = [];
    for (const pageNum of selectedPages) {
      const singleDoc = await PDFDocument.create();
      const [copied] = await singleDoc.copyPages(srcDoc, [pageNum - 1]);
      singleDoc.addPage(copied);
      const outBytes = await singleDoc.save();

      const filename = `${base}_p${pageNum}.pdf`;
      let target: string;
      if (explicitDir) {
        target = path.join(outDir, filename);
        if (ctx.noClobber) {
          let exists = false;
          try {
            await fs.access(target);
            exists = true;
          } catch {
            exists = false;
          }
          if (exists) {
            throw new PixyError(`Output file already exists (--no-clobber): ${target}`, {
              code: 'OUTPUT_EXISTS',
              exitCode: ExitCode.INPUT_ERROR,
            });
          }
        }
      } else {
        target = await getAvailableOutputPath(outDir, filename);
      }

      await fs.writeFile(target, outBytes);
      outputs.push({ page: pageNum, path: target, sizeBytes: outBytes.byteLength });
    }

    return {
      data: {
        action: 'split',
        mode: 'each',
        input: inputPath,
        pages: selectedPages,
        outputs,
      },
      text: `Split ${selectedPages.length} page(s) into ${outDir}`,
    };
  }

  const outDoc = await PDFDocument.create();
  const copiedPages = await outDoc.copyPages(
    srcDoc,
    selectedPages.map((p) => p - 1)
  );
  for (const page of copiedPages) {
    outDoc.addPage(page);
  }
  const outBytes = await outDoc.save();

  const outPath = await resolveFileOutput({
    inputPath,
    domain: 'doc',
    action: 'pdf-pages',
    defaultFilename: `${base}_pages.pdf`,
    explicitOutput: typeof args.output === 'string' ? args.output : undefined,
    noClobber: ctx.noClobber,
    allowStdout: false,
  });
  await fs.writeFile(outPath, outBytes);

  return {
    data: {
      action: 'split',
      mode: 'single',
      input: inputPath,
      pages: selectedPages,
      output: outPath,
      pageCount: outDoc.getPageCount(),
      sizeBytes: outBytes.byteLength,
    },
    text: `Extracted ${selectedPages.length} page(s) -> ${outPath}`,
  };
};
