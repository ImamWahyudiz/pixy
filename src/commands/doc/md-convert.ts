import path from 'node:path';
import domino from '@mixmark-io/domino';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText, writeOutputText } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const html = await readInputText(rawInput);
  const extractMain = !args.fullPage;

  let targetHtml = html;
  let title: string | null = null;
  let extractedMain = false;

  try {
    const doc = domino.createDocument(html);
    title = doc.querySelector?.('title')?.textContent?.trim() || null;

    if (extractMain) {
      const mainEl = doc.querySelector?.('article') ?? doc.querySelector?.('main');
      if (mainEl && mainEl.innerHTML.trim()) {
        targetHtml = mainEl.innerHTML;
        extractedMain = true;
      } else if (doc.body?.innerHTML) {
        targetHtml = doc.body.innerHTML;
      }
    } else if (doc.body?.innerHTML) {
      targetHtml = doc.body.innerHTML;
    }
  } catch {
    // Fallback to raw HTML
  }

  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
  });
  td.use(gfm);
  td.remove(['head', 'script', 'style', 'noscript', 'svg' as keyof HTMLElementTagNameMap]);
  td.addRule('dropEmptyLinks', {
    filter: 'a',
    replacement(content, node) {
      if (!content.trim()) return '';
      const href = (node as unknown as { getAttribute?: (k: string) => string | null }).getAttribute?.('href');
      return href ? `[${content}](${href})` : content;
    },
  });
  if (extractMain && !extractedMain) {
    td.remove(['nav', 'footer', 'aside']);
  }

  let markdown = td.turndown(targetHtml).trim();
  if (title && !markdown.startsWith('# ')) {
    markdown = `# ${title}\n\n${markdown}`;
  }
  if (markdown.length > 0) markdown += '\n';

  let savedPath: string | null = null;
  let wroteStdout = false;
  if (typeof args.output === 'string') {
    const baseName = rawInput === '-' ? 'converted' : path.parse(rawInput).name;
    const outPath = await resolveFileOutput({
      inputPath: rawInput,
      domain: 'doc',
      action: 'md-convert',
      defaultFilename: `${baseName}.md`,
      explicitOutput: args.output,
      noClobber: ctx.noClobber,
    });
    wroteStdout = outPath === '-';
    savedPath = await writeOutputText(outPath, markdown, ctx.noClobber);
  }

  return {
    data: {
      input: rawInput === '-' ? 'stdin' : path.resolve(rawInput),
      title,
      extractedMain,
      output: savedPath ?? (wroteStdout ? 'stdout' : null),
      markdown: savedPath || wroteStdout ? undefined : markdown,
    },
    text: wroteStdout ? '' : savedPath ? `Converted HTML -> ${savedPath}` : markdown,
  };
};
