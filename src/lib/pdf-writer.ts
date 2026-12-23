import { PDFDocument, type PDFFont, type PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { inlinesToPlainText, parseMarkdown } from './markdown.js';

const PAGE_WIDTH = 595.28; // A4
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 50;
const MARGIN_TOP = 54;
const MARGIN_BOTTOM = 54;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const WINANSI_MAP: Record<string, string> = {
  '\u2014': '--',
  '\u2013': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u2022': '*',
  '\u2026': '...',
  '\u2192': '->',
  '\u2190': '<-',
  '\u2194': '<->',
  '\u00A0': ' ',
  '\u2264': '<=',
  '\u2265': '>=',
  '\u2260': '!=',
  '\u00D7': 'x',
};

export function sanitizeWinAnsi(raw: string): string {
  let out = '';
  for (const ch of raw) {
    if (WINANSI_MAP[ch] !== undefined) {
      out += WINANSI_MAP[ch];
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code === 0x09) {
      out += '  ';
    } else if (code >= 0x20 && code <= 0xff) {
      out += ch;
    } else if (code > 0xff) {
      out += '?';
    }
  }
  return out;
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = sanitizeWinAnsi(text);
  const words = safe.split(/\s+/).filter(Boolean);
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

export async function buildPdfFromMarkdown(
  markdown: string,
  opts: { title?: string } = {}
): Promise<Buffer> {
  const blocks = parseMarkdown(markdown);
  if (opts.title && !blocks.some((b) => b.type === 'heading' && b.level === 1)) {
    blocks.unshift({ type: 'heading', level: 1, inlines: [{ type: 'text', text: opts.title }] });
  }

  const pdfDoc = await PDFDocument.create();
  if (opts.title) pdfDoc.setTitle(sanitizeWinAnsi(opts.title));

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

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
      drawWrapped(inlinesToPlainText(block.inlines), fontBold, size, lineHeight);
      y -= 4;
      continue;
    }

    if (block.type === 'paragraph') {
      drawWrapped(inlinesToPlainText(block.inlines), fontRegular, 10.5, 15);
      y -= 6;
      continue;
    }

    if (block.type === 'blockquote') {
      const text = inlinesToPlainText(block.inlines);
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
      block.items.forEach((item, idx) => {
        const prefix = block.ordered ? `${idx + 1}. ` : '* ';
        drawWrapped(`${prefix}${inlinesToPlainText(item)}`, fontRegular, 10.5, 15, 14);
      });
      y -= 6;
      continue;
    }

    if (block.type === 'code') {
      const rawLines = block.text.split('\n');
      const wrapped: string[] = [];
      for (const rl of rawLines) {
        wrapped.push(...wrapText(rl || ' ', fontMono, 9, CONTENT_WIDTH - 16));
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
          wrapText(inlinesToPlainText(c), row.isHeader ? fontBold : fontRegular, fontSize, colW - 8)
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
  return Buffer.from(bytes);
}
