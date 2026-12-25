import fs from 'node:fs/promises';
import path from 'node:path';
import domino from '@mixmark-io/domino';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { extractText, getDocumentProxy } from 'unpdf';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath, writeOutputBuffer } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { buildDocxFromMarkdown } from '../../lib/docx-writer.js';
import { extractDocxMarkdown } from '../../lib/ooxml.js';
import { buildPdfFromMarkdown } from '../../lib/pdf-writer.js';

export type DocTargetFormat = 'docx' | 'pdf';

function htmlToMarkdown(html: string): string {
  let targetHtml = html;
  let title: string | null = null;
  try {
    const doc = domino.createDocument(html);
    title = doc.querySelector?.('title')?.textContent?.trim() || null;
    const mainEl = doc.querySelector?.('article') ?? doc.querySelector?.('main');
    if (mainEl && mainEl.innerHTML.trim()) {
      targetHtml = mainEl.innerHTML;
    } else if (doc.body?.innerHTML) {
      targetHtml = doc.body.innerHTML;
    }
  } catch {
    // Fallback to raw HTML
  }

  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
  td.use(gfm);
  td.remove(['head', 'script', 'style', 'noscript']);
  let md = td.turndown(targetHtml).trim();
  if (title && !md.startsWith('# ')) {
    md = `# ${title}\n\n${md}`;
  }
  return md ? `${md}\n` : '';
}

async function pdfBufferToMarkdown(buf: Buffer): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  try {
    const pageNums = Array.from({ length: pdf.numPages }, (_, i) => i + 1);
    const res = await extractText(pdf, { pages: pageNums, mergePages: false });
    const sections = pageNums.map((p, idx) => {
      const text = (res.text[idx] ?? '').trim();
      return pageNums.length > 1 ? `## Page ${p}\n\n${text}` : text;
    });
    return sections.filter(Boolean).join('\n\n') + '\n';
  } finally {
    await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
  }
}

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  const to = String(args.to ?? '').trim().toLowerCase() as DocTargetFormat;
  if (!rawInput || !to) {
    throw new PixyError('Missing required arguments: inputPath and --to <format>.', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  if (to !== 'docx' && to !== 'pdf') {
    throw new PixyError(`Invalid --to format "${to}". Expected: docx, pdf.`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const inputPath = path.resolve(cleanPath(rawInput));
  const ext = path.extname(inputPath).toLowerCase();
  const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : undefined;

  let buf: Buffer;
  try {
    buf = await fs.readFile(inputPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new PixyError(`Input file not found: ${inputPath}`, {
        code: 'INPUT_NOT_FOUND',
        exitCode: ExitCode.INPUT_ERROR,
        cause: err,
      });
    }
    throw err;
  }

  let markdown: string;
  if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
    markdown = buf.toString('utf8').replace(/^\uFEFF/, '');
  } else if (ext === '.html' || ext === '.htm') {
    markdown = htmlToMarkdown(buf.toString('utf8'));
  } else if (ext === '.docx') {
    markdown = extractDocxMarkdown(buf).markdown;
  } else if (ext === '.pdf') {
    markdown = await pdfBufferToMarkdown(buf);
  } else {
    throw new PixyError(
      `Unsupported input extension "${ext}". Supported: .md, .markdown, .txt, .html, .htm, .docx, .pdf`,
      { code: 'UNSUPPORTED_FORMAT', exitCode: ExitCode.INPUT_ERROR }
    );
  }

  let outBytes: Buffer;
  if (to === 'docx') {
    outBytes = buildDocxFromMarkdown(markdown, { title });
  } else {
    const pdf = await buildPdfFromMarkdown(markdown, { title });
    outBytes = pdf.bytes;
    if (pdf.lostCharacters.length > 0) {
      const sample = pdf.lostCharacters.slice(0, 10).join(' ');
      ctx.warn(
        `The PDF fonts cannot show ${pdf.lostCharacters.length} character(s) used in this document (${sample}); each was replaced with "?" or its unaccented letter. Use --to docx to keep them.`
      );
    }
  }

  const outPath = await resolveFileOutput({
    inputPath,
    domain: 'doc',
    action: 'convert',
    defaultFilename: `${path.parse(inputPath).name}.${to}`,
    explicitOutput: typeof args.output === 'string' ? args.output : undefined,
    noClobber: ctx.noClobber,
    allowStdout: false,
  });

  const savedPath = await writeOutputBuffer(outPath, outBytes, ctx.noClobber);
  return {
    data: {
      input: inputPath,
      from: ext.replace(/^\./, ''),
      to,
      output: savedPath,
      bytes: outBytes.length,
    },
    text: `Converted ${ext} -> ${to}: ${savedPath} (${outBytes.length} bytes)`,
  };
};
