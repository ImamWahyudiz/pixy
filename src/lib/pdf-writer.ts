import { PDFDocument, type PDFFont, type PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { type InlineNode, inlinesToPlainText, parseMarkdown } from './markdown.js';

const PAGE_WIDTH = 595.28; // A4
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 50;
const MARGIN_TOP = 54;
const MARGIN_BOTTOM = 54;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const LOOKALIKES: Record<string, string> = {
  '\u2192': '->',
  '\u2190': '<-',
  '\u2194': '<->',
  '\u21D2': '=>',
  '\u2264': '<=',
  '\u2265': '>=',
  '\u2260': '!=',
  '\u2212': '-',
  '\u2010': '-',
  '\u2011': '-',
  '\u2713': 'v',
  '\u2714': 'v',
};
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Variation_Selector}]/u;

/**
 * Rewrites text to what the built-in PDF fonts can draw (the Windows-1252 set). A letter with an
 * unsupported accent loses the accent, and anything else becomes "?". Both are added to `lost`.
 */
export function toDrawableText(raw: string, supported: Set<number>, lost: Set<string>): string {
  let out = '';
  for (const { segment } of new Intl.Segmenter().segment(raw.normalize('NFC'))) {
    let drawn = '';
    let missing = false;
    for (const ch of segment) {
      if (supported.has(ch.codePointAt(0)!)) drawn += ch;
      else if (ch === '\t') drawn += '    ';
      else if (LOOKALIKES[ch]) drawn += LOOKALIKES[ch];
      else if (/\s/.test(ch)) drawn += ' ';
      else if (!INVISIBLE.test(ch)) {
        const base = ch.normalize('NFD')[0];
        if (supported.has(base.codePointAt(0)!)) drawn += base;
        missing = true;
      }
    }
    if (missing) lost.add(segment);
    out += missing && !drawn ? '?' : drawn;
  }
  return out;
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (font.widthOfTextAtSize(word, size) <= maxWidth) {
        current = word;
      } else {
        // Hard-break overlong token
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, size) > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Hard-wraps a line of code, keeping its indentation and inner spacing. */
function wrapCode(line: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const perLine = Math.floor(maxWidth / font.widthOfTextAtSize('m', size));
  const out: string[] = [];
  for (let i = 0; i < line.length; i += perLine) out.push(line.slice(i, i + perLine));
  return out.length > 0 ? out : [''];
}

/** `lostCharacters` lists what the PDF could not show as written. */
export async function buildPdfFromMarkdown(
  markdown: string,
  opts: { title?: string } = {}
): Promise<{ bytes: Buffer; lostCharacters: string[] }> {
  const blocks = parseMarkdown(markdown);
  if (opts.title && !blocks.some((b) => b.type === 'heading' && b.level === 1)) {
    blocks.unshift({ type: 'heading', level: 1, inlines: [{ type: 'text', text: opts.title }] });
  }

  const pdfDoc = await PDFDocument.create();
  if (opts.title) pdfDoc.setTitle(opts.title);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  const supported = new Set(fontRegular.getCharacterSet());
  const lost = new Set<string>();
  const drawable = (text: string) => toDrawableText(text, supported, lost);
  const plain = (inlines: InlineNode[]) => drawable(inlinesToPlainText(inlines));

  let page: PDFPage = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN_TOP;

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN_BOTTOM) {
      page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN_TOP;
    }
  };

  const drawWrapped = (
    text: string,
    font: PDFFont,
    size: number,
    lineHeight: number,
    xOffset = 0,
    color = rgb(0.1, 0.12, 0.16)
  ) => {
    const lines = wrapText(text, font, size, CONTENT_WIDTH - xOffset);
    for (const line of lines) {
      ensureSpace(lineHeight);
      page.drawText(line, { x: MARGIN_X + xOffset, y: y - size, size, font, color });
      y -= lineHeight;
    }
  };

  for (const block of blocks) {
    if (block.type === 'heading') {
      const sizes = [20, 16, 13.5, 12, 11, 10.5];
      const size = sizes[Math.min(5, Math.max(0, block.level - 1))];
      const lineHeight = size * 1.35;
      y -= 6;
      drawWrapped(plain(block.inlines), fontBold, size, lineHeight);
      y -= 4;
      continue;
    }

    if (block.type === 'paragraph') {
      drawWrapped(plain(block.inlines), fontRegular, 10.5, 15);
      y -= 6;
      continue;
    }

    if (block.type === 'blockquote') {
      const text = plain(block.inlines);
      const lines = wrapText(text, fontItalic, 10.5, CONTENT_WIDTH - 16);
      const totalH = lines.length * 15;
      ensureSpace(totalH);
      page.drawRectangle({
        x: MARGIN_X + 2,
        y: y - totalH + 2,
        width: 2.5,
        height: totalH,
        color: rgb(0.58, 0.64, 0.72),
      });
      for (const line of lines) {
        page.drawText(line, {
          x: MARGIN_X + 12,
          y: y - 10.5,
          size: 10.5,
          font: fontItalic,
          color: rgb(0.28, 0.33, 0.41),
        });
        y -= 15;
      }
      y -= 6;
      continue;
    }

    if (block.type === 'list') {
      for (const item of block.items) {
        drawWrapped(`${item.marker} ${plain(item.inlines)}`, fontRegular, 10.5, 15, 14 * Math.min(item.level + 1, 12));
      }
      y -= 6;
      continue;
    }

    if (block.type === 'code') {
      const rawLines = block.text.split('\n');
      const wrapped: string[] = [];
      for (const rl of rawLines) {
        wrapped.push(...wrapCode(drawable(rl), fontMono, 9, CONTENT_WIDTH - 16));
      }
      const lineH = 12.5;
      const boxH = wrapped.length * lineH + 10;
      ensureSpace(Math.min(boxH, 120));
      let idx = 0;
      while (idx < wrapped.length) {
        const availLines = Math.max(1, Math.floor((y - MARGIN_BOTTOM - 10) / lineH));
        const chunk = wrapped.slice(idx, idx + availLines);
        const chunkH = chunk.length * lineH + 10;
        page.drawRectangle({
          x: MARGIN_X,
          y: y - chunkH,
          width: CONTENT_WIDTH,
          height: chunkH,
          color: rgb(0.95, 0.96, 0.98),
          borderColor: rgb(0.85, 0.88, 0.92),
          borderWidth: 0.5,
        });
        let cy = y - 6;
        for (const line of chunk) {
          page.drawText(line, {
            x: MARGIN_X + 8,
            y: cy - 9,
            size: 9,
            font: fontMono,
            color: rgb(0.12, 0.16, 0.23),
          });
          cy -= lineH;
        }
        y -= chunkH + 6;
        idx += chunk.length;
        if (idx < wrapped.length) {
          page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
          y = PAGE_HEIGHT - MARGIN_TOP;
        }
      }
      continue;
    }

    if (block.type === 'table') {
      const colCount = Math.max(1, block.headers.length);
      const colW = CONTENT_WIDTH / colCount;
      const fontSize = 9;
      const lineH = 12;
      const allRows = [
        { cells: block.headers, isHeader: true },
        ...block.rows.map((r) => ({ cells: r, isHeader: false })),
      ];

      for (const row of allRows) {
        const cellWrapped = row.cells.map((c) =>
          wrapText(plain(c), row.isHeader ? fontBold : fontRegular, fontSize, colW - 8)
        );
        const maxLines = Math.max(1, ...cellWrapped.map((l) => l.length));
        const rowH = maxLines * lineH + 8;
        ensureSpace(rowH);

        for (let c = 0; c < colCount; c++) {
          const x = MARGIN_X + c * colW;
          page.drawRectangle({
            x,
            y: y - rowH,
            width: colW,
            height: rowH,
            color: row.isHeader ? rgb(0.9, 0.93, 0.96) : rgb(1, 1, 1),
            borderColor: rgb(0.78, 0.82, 0.88),
            borderWidth: 0.5,
          });
          const lines = cellWrapped[c] ?? [''];
          let cy = y - 4;
          for (const line of lines) {
            page.drawText(line, {
              x: x + 4,
              y: cy - fontSize,
              size: fontSize,
              font: row.isHeader ? fontBold : fontRegular,
              color: rgb(0.1, 0.12, 0.16),
            });
            cy -= lineH;
          }
        }
        y -= rowH;
      }
      y -= 8;
      continue;
    }

    if (block.type === 'hr') {
      ensureSpace(14);
      y -= 4;
      page.drawLine({
        start: { x: MARGIN_X, y },
        end: { x: PAGE_WIDTH - MARGIN_X, y },
        thickness: 0.75,
        color: rgb(0.8, 0.84, 0.88),
      });
      y -= 10;
    }
  }

  // Page footer numbering
  const pages = pdfDoc.getPages();
  for (let i = 0; i < pages.length; i++) {
    const label = `${i + 1} / ${pages.length}`;
    const w = fontRegular.widthOfTextAtSize(label, 8.5);
    pages[i].drawText(label, {
      x: (PAGE_WIDTH - w) / 2,
      y: 24,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.45, 0.5, 0.58),
    });
  }

  const bytes = await pdfDoc.save();
  return { bytes: Buffer.from(bytes), lostCharacters: [...lost] };
}
