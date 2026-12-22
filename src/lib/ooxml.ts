import path from 'node:path';
import { unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';
import { ExitCode, PixyError } from '../core/errors.js';

function decodeUtf8(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('utf8');
}

function safeUnzip(buf: Buffer, maxBytes = 250 * 1024 * 1024): Record<string, Uint8Array> {
  let files: Record<string, Uint8Array>;
  try {
    let declaredBytes = 0;
    let count = 0;
    files = unzipSync(new Uint8Array(buf), {
      filter(file) {
        count++;
        declaredBytes += file.originalSize ?? 0;
        if (count > 20_000 || declaredBytes > maxBytes) {
          throw new PixyError('OOXML archive exceeds uncompressed size safety limit.', {
            code: 'ARCHIVE_LIMIT_EXCEEDED',
            exitCode: ExitCode.INPUT_ERROR,
          });
        }
        return true;
      },
    });
  } catch (err) {
    if (err instanceof PixyError) throw err;
    throw new PixyError(`Invalid or corrupted OOXML archive: ${err instanceof Error ? err.message : String(err)}`, {
      code: 'INVALID_OFFICE_FILE',
      exitCode: ExitCode.INPUT_ERROR,
      cause: err,
    });
  }
  let total = 0;
  for (const data of Object.values(files)) {
    total += data.byteLength;
    if (total > maxBytes) {
      throw new PixyError('OOXML archive exceeds uncompressed size safety limit.', {
        code: 'ARCHIVE_LIMIT_EXCEEDED',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
  }
  return files;
}

function createSafeParser(): SaxesParser {
  const parser = new SaxesParser({ xmlns: false });
  parser.on('error', (err) => {
    throw new PixyError(`Malformed OOXML XML: ${err.message}`, {
      code: 'INVALID_OFFICE_FILE',
      exitCode: ExitCode.INPUT_ERROR,
      cause: err,
    });
  });
  return parser;
}

function getAttr(attrs: Record<string, string>, name: string): string | undefined {
  if (attrs[name] !== undefined) return attrs[name];
  const suffix = `:${name}`;
  for (const [k, v] of Object.entries(attrs)) {
    if (k === name || k.endsWith(suffix)) return v;
  }
  return undefined;
}

function parseRels(xml: string | undefined): Map<string, { target: string; type: string }> {
  const map = new Map<string, { target: string; type: string }>();
  if (!xml) return map;
  const parser = createSafeParser();
  parser.on('opentag', (node) => {
    if (node.name === 'Relationship') {
      const id = node.attributes.Id;
      const target = node.attributes.Target;
      const type = node.attributes.Type ?? '';
      if (id && target) {
        map.set(id, { target, type });
      }
    }
  });
  parser.write(xml).close();
  return map;
}

// ============================================================================
// DOCX -> Markdown
// ============================================================================

function parseNumbering(xml: string | undefined): Map<string, 'ordered' | 'unordered'> {
  const result = new Map<string, 'ordered' | 'unordered'>();
  if (!xml) return result;

  const abstractFmt = new Map<string, 'ordered' | 'unordered'>();
  const numToAbstract = new Map<string, string>();
  let curAbstractId: string | null = null;
  let curNumId: string | null = null;

  const parser = createSafeParser();
  parser.on('opentag', (node) => {
    if (node.name === 'w:abstractNum') {
      curAbstractId = getAttr(node.attributes, 'abstractNumId') ?? null;
    } else if (node.name === 'w:numFmt' && curAbstractId) {
      const val = getAttr(node.attributes, 'val') ?? '';
      if (!abstractFmt.has(curAbstractId)) {
        abstractFmt.set(curAbstractId, val === 'bullet' ? 'unordered' : 'ordered');
      }
    } else if (node.name === 'w:num') {
      curNumId = getAttr(node.attributes, 'numId') ?? null;
    } else if (node.name === 'w:abstractNumId' && curNumId) {
      const val = getAttr(node.attributes, 'val');
      if (val) numToAbstract.set(curNumId, val);
    }
  });
  parser.on('closetag', (node) => {
    if (node.name === 'w:abstractNum') curAbstractId = null;
    if (node.name === 'w:num') curNumId = null;
  });
  parser.write(xml).close();

  for (const [numId, absId] of numToAbstract.entries()) {
    result.set(numId, abstractFmt.get(absId) ?? 'unordered');
  }
  return result;
}

export interface DocxExtractResult {
  markdown: string;
  paragraphs: number;
  tables: number;
}

export function extractDocxMarkdown(buf: Buffer): DocxExtractResult {
  const files = safeUnzip(buf);
  const docBytes = files['word/document.xml'];
  if (!docBytes) {
    throw new PixyError('Invalid .docx file: missing word/document.xml.', {
      code: 'INVALID_OFFICE_FILE',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const rels = parseRels(files['word/_rels/document.xml.rels'] ? decodeUtf8(files['word/_rels/document.xml.rels']) : undefined);
  const numbering = parseNumbering(files['word/numbering.xml'] ? decodeUtf8(files['word/numbering.xml']) : undefined);

  const blocks: string[] = [];
  let paragraphCount = 0;
  let tableCount = 0;

  let inParagraph = false;
  let pStyle = '';
  let pNumId = '';
  let pIlvl = 0;
  let pChunks: string[] = [];

  let inRun = false;
  let rBold = false;
  let rItalic = false;
  let rStrike = false;
  let rCode = false;
  let rText = '';
  let collectText = false;

  let inHyperlink = false;
  let hyperlinkUrl = '';
  let hyperlinkChunks: string[] = [];

  let tableDepth = 0;
  let tableRows: string[][] = [];
  let curRow: string[] = [];
  let inCell = false;
  let cellParagraphs: string[] = [];

  const wrapStyled = (text: string, prefix: string, suffix: string): string => {
    const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!m || !m[2]) return text;
    return `${m[1]}${prefix}${m[2]}${suffix}${m[3]}`;
  };

  const flushRun = () => {
    if (!inRun) return;
    if (rText.length > 0) {
      let formatted = rText;
      if (rCode) {
        formatted = `\`${formatted.replace(/`/g, '\\`')}\``;
      } else {
        if (rBold && formatted.trim()) formatted = wrapStyled(formatted, '**', '**');
        if (rItalic && formatted.trim()) formatted = wrapStyled(formatted, '*', '*');
        if (rStrike && formatted.trim()) formatted = wrapStyled(formatted, '~~', '~~');
      }
      if (inHyperlink) hyperlinkChunks.push(formatted);
      else pChunks.push(formatted);
    }
    inRun = false;
    rBold = false;
    rItalic = false;
    rStrike = false;
    rCode = false;
    rText = '';
  };

  const parser = createSafeParser();

  parser.on('opentag', (node) => {
    const name = node.name;
    if (name === 'w:tbl') {
      tableDepth++;
      if (tableDepth === 1) {
        tableRows = [];
      }
    } else if (name === 'w:tr' && tableDepth === 1) {
      curRow = [];
    } else if (name === 'w:tc' && tableDepth === 1) {
      inCell = true;
      cellParagraphs = [];
    } else if (name === 'w:p') {
      inParagraph = true;
      pStyle = '';
      pNumId = '';
      pIlvl = 0;
      pChunks = [];
    } else if (inParagraph && name === 'w:pStyle') {
      pStyle = getAttr(node.attributes, 'val') ?? '';
    } else if (inParagraph && name === 'w:numId') {
      pNumId = getAttr(node.attributes, 'val') ?? '';
    } else if (inParagraph && name === 'w:ilvl') {
      pIlvl = Number(getAttr(node.attributes, 'val') ?? 0) || 0;
    } else if (inParagraph && name === 'w:hyperlink') {
      inHyperlink = true;
      const rId = getAttr(node.attributes, 'id') ?? '';
      const rel = rels.get(rId);
      hyperlinkUrl = rel?.target ?? '';
      hyperlinkChunks = [];
    } else if (inParagraph && name === 'w:r') {
      inRun = true;
      rBold = false;
      rItalic = false;
      rStrike = false;
      rCode = false;
      rText = '';
    } else if (inRun && name === 'w:b') {
      const val = getAttr(node.attributes, 'val');
      rBold = val !== '0' && val !== 'false';
    } else if (inRun && name === 'w:i') {
      const val = getAttr(node.attributes, 'val');
      rItalic = val !== '0' && val !== 'false';
    } else if (inRun && name === 'w:strike') {
      const val = getAttr(node.attributes, 'val');
      rStrike = val !== '0' && val !== 'false';
    } else if (inRun && name === 'w:rFonts') {
      const font = (getAttr(node.attributes, 'ascii') ?? getAttr(node.attributes, 'hAnsi') ?? '').toLowerCase();
      if (font.includes('mono') || font.includes('consolas') || font.includes('courier')) {
        rCode = true;
      }
    } else if (inRun && name === 'w:rStyle') {
      const val = (getAttr(node.attributes, 'val') ?? '').toLowerCase();
      if (val.includes('code')) rCode = true;
    } else if (inRun && name === 'w:t') {
      collectText = true;
    } else if (inRun && name === 'w:tab') {
      rText += '\t';
    } else if (inRun && name === 'w:br') {
      rText += '  \n';
    }
  });

  parser.on('text', (txt) => {
    if (collectText && inRun) {
      rText += txt;
    }
  });

  parser.on('closetag', (node) => {
    const name = node.name;
    if (name === 'w:t') {
      collectText = false;
    } else if (name === 'w:r') {
      flushRun();
    } else if (name === 'w:hyperlink' && inHyperlink) {
      const label = hyperlinkChunks.join('').trim() || hyperlinkUrl;
      pChunks.push(hyperlinkUrl ? `[${label}](${hyperlinkUrl})` : label);
      inHyperlink = false;
      hyperlinkUrl = '';
      hyperlinkChunks = [];
    } else if (name === 'w:p' && inParagraph) {
      inParagraph = false;
      paragraphCount++;
      const text = pChunks.join('').trim();
      if (inCell) {
        if (text) cellParagraphs.push(text.replace(/\|/g, '\\|').replace(/\n/g, ' '));
        return;
      }
      if (!text) return;

      const headingMatch = pStyle.match(/^Heading([1-6])$/i);
      if (headingMatch) {
        blocks.push(`${'#'.repeat(Number(headingMatch[1]))} ${text}`);
      } else if (/^Title$/i.test(pStyle)) {
        blocks.push(`# ${text}`);
      } else if (pNumId) {
        const listKind = numbering.get(pNumId) ?? 'unordered';
        const indent = '  '.repeat(Math.max(0, pIlvl));
        const marker = listKind === 'ordered' ? '1.' : '-';
        blocks.push(`${indent}${marker} ${text}`);
      } else {
        blocks.push(text);
      }
    } else if (name === 'w:tc' && tableDepth === 1 && inCell) {
      inCell = false;
      curRow.push(cellParagraphs.join(' '));
    } else if (name === 'w:tr' && tableDepth === 1) {
      tableRows.push(curRow);
    } else if (name === 'w:tbl' && tableDepth > 0) {
      if (tableDepth === 1) {
        tableCount++;
        if (tableRows.length > 0) {
          const colCount = Math.max(...tableRows.map((r) => r.length));
          const padRow = (r: string[]) => Array.from({ length: colCount }, (_, i) => r[i] ?? '');
          const header = padRow(tableRows[0]);
          const mdLines = [
            `| ${header.join(' | ')} |`,
            `| ${header.map(() => '---').join(' | ')} |`,
            ...tableRows.slice(1).map((r) => `| ${padRow(r).join(' | ')} |`),
          ];
          blocks.push(mdLines.join('\n'));
        }
      }
      tableDepth--;
    }
  });

  parser.write(decodeUtf8(docBytes)).close();

  return {
    markdown: blocks.join('\n\n') + (blocks.length > 0 ? '\n' : ''),
    paragraphs: paragraphCount,
    tables: tableCount,
  };
}

// ============================================================================
// XLSX -> Sheets (JSON / CSV)
// ============================================================================

export type CellValue = string | number | boolean | null;

export interface XlsxSheetData {
  name: string;
  rowCount: number;
  colCount: number;
  rows: CellValue[][];
  objects: Record<string, CellValue>[];
}

export interface XlsxExtractResult {
  sheetNames: string[];
  sheets: XlsxSheetData[];
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function excelSerialToIso(serial: number, date1904: boolean): string {
  const baseOffset = date1904 ? 24107 : 25569;
  const utcMs = Math.round((serial - baseOffset) * 86_400_000);
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return String(serial);
  const iso = d.toISOString();
  return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  let inSi = false;
  let inT = false;
  let inRPh = false;
  let buf = '';

  const parser = createSafeParser();
  parser.on('opentag', (node) => {
    if (node.name === 'si') {
      inSi = true;
      buf = '';
    } else if (inSi && node.name === 'rPh') {
      inRPh = true;
    } else if (inSi && !inRPh && node.name === 't') {
      inT = true;
    }
  });
  parser.on('text', (txt) => {
    if (inT) buf += txt;
  });
  parser.on('closetag', (node) => {
    if (node.name === 't') inT = false;
    else if (node.name === 'rPh') inRPh = false;
    else if (node.name === 'si' && inSi) {
      inSi = false;
      strings.push(buf);
    }
  });
  parser.write(xml).close();
  return strings;
}

function isDateFormatCode(code: string): boolean {
  const cleaned = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').toLowerCase();
  return /[ymdhis]/.test(cleaned);
}

function parseDateStyleIndices(xml: string | undefined): Set<number> {
  const dateStyles = new Set<number>();
  if (!xml) return dateStyles;

  const customDateNumFmts = new Set<number>();
  let inCellXfs = false;
  let xfIndex = 0;

  const parser = createSafeParser();
  parser.on('opentag', (node) => {
    if (node.name === 'numFmt') {
      const id = Number(node.attributes.numFmtId);
      const code = node.attributes.formatCode ?? '';
      if (Number.isFinite(id) && isDateFormatCode(code)) {
        customDateNumFmts.add(id);
      }
    } else if (node.name === 'cellXfs') {
      inCellXfs = true;
      xfIndex = 0;
    } else if (inCellXfs && node.name === 'xf') {
      const numFmtId = Number(node.attributes.numFmtId ?? 0);
      const isBuiltInDate = (numFmtId >= 14 && numFmtId <= 22) || (numFmtId >= 45 && numFmtId <= 47);
      if (isBuiltInDate || customDateNumFmts.has(numFmtId)) {
        dateStyles.add(xfIndex);
      }
      xfIndex++;
    }
  });
  parser.on('closetag', (node) => {
    if (node.name === 'cellXfs') inCellXfs = false;
  });
  parser.write(xml).close();
  return dateStyles;
}

function parseWorkbook(xml: string): { date1904: boolean; sheets: { name: string; rId: string }[] } {
  let date1904 = false;
  const sheets: { name: string; rId: string }[] = [];
  const parser = createSafeParser();
  parser.on('opentag', (node) => {
    if (node.name === 'workbookPr') {
      const val = node.attributes.date1904;
      date1904 = val === '1' || val === 'true';
    } else if (node.name === 'sheet') {
      const name = node.attributes.name ?? 'Sheet';
      const rId = getAttr(node.attributes, 'id') ?? '';
      sheets.push({ name, rId });
    }
  });
  parser.write(xml).close();
  return { date1904, sheets };
}

function parseWorksheetRows(
  xml: string,
  sharedStrings: string[],
  dateStyleIndices: Set<number>,
  date1904: boolean
): { rows: CellValue[][]; colCount: number } {
  const rowMap = new Map<number, CellValue[]>();
  let maxRow = -1;
  let maxCol = 0;

  let curRowIdx = -1;
  let curColIdx = 0;
  let curCellType = '';
  let curStyleIdx = -1;
  let inV = false;
  let inInlineT = false;
  let valBuf = '';

  const parser = createSafeParser();
  parser.on('opentag', (node) => {
    if (node.name === 'row') {
      const rAttr = Number(node.attributes.r);
      curRowIdx = Number.isFinite(rAttr) && rAttr >= 1 ? rAttr - 1 : maxRow + 1;
      if (curRowIdx > maxRow) maxRow = curRowIdx;
      if (!rowMap.has(curRowIdx)) rowMap.set(curRowIdx, []);
      curColIdx = 0;
    } else if (node.name === 'c') {
      const ref = node.attributes.r;
      curColIdx = ref ? colRefToIndex(ref) : curColIdx;
      curCellType = node.attributes.t ?? '';
      curStyleIdx = node.attributes.s !== undefined ? Number(node.attributes.s) : -1;
      valBuf = '';
    } else if (node.name === 'v') {
      inV = true;
      valBuf = '';
    } else if (node.name === 't' && curCellType === 'inlineStr') {
      inInlineT = true;
    }
  });

  parser.on('text', (txt) => {
    if (inV || inInlineT) valBuf += txt;
  });

  parser.on('closetag', (node) => {
    if (node.name === 'v') {
      inV = false;
    } else if (node.name === 't') {
      inInlineT = false;
    } else if (node.name === 'c' && curRowIdx >= 0) {
      let cellVal: CellValue = null;
      if (curCellType === 's') {
        const idx = Number(valBuf);
        cellVal = sharedStrings[idx] ?? '';
      } else if (curCellType === 'inlineStr' || curCellType === 'str' || curCellType === 'e') {
        cellVal = valBuf;
      } else if (curCellType === 'b') {
        cellVal = valBuf === '1' || valBuf.toLowerCase() === 'true';
      } else if (valBuf !== '') {
        const num = Number(valBuf);
        if (Number.isFinite(num)) {
          cellVal = dateStyleIndices.has(curStyleIdx) ? excelSerialToIso(num, date1904) : num;
        } else {
          cellVal = valBuf;
        }
      }

      const row = rowMap.get(curRowIdx)!;
      row[curColIdx] = cellVal;
      if (curColIdx + 1 > maxCol) maxCol = curColIdx + 1;
      curColIdx++;
    }
  });

  parser.write(xml).close();

  const rows: CellValue[][] = [];
  if (maxRow >= 0 && maxCol > 0 && (maxRow + 1) * maxCol > 2_000_000) {
    throw new PixyError(
      `Worksheet grid (${maxRow + 1}x${maxCol}) exceeds safe memory limit (2,000,000 cells).`,
      { code: 'SPREADSHEET_TOO_LARGE', exitCode: ExitCode.INPUT_ERROR }
    );
  }
  for (let r = 0; r <= maxRow; r++) {
    const raw = rowMap.get(r) ?? [];
    const normalized = Array.from({ length: maxCol }, (_, c) => (raw[c] !== undefined ? raw[c] : null));
    rows.push(normalized);
  }
  return { rows, colCount: maxCol };
}

export function extractXlsx(buf: Buffer, opts: { sheet?: string } = {}): XlsxExtractResult {
  const files = safeUnzip(buf);
  const wbBytes = files['xl/workbook.xml'];
  if (!wbBytes) {
    throw new PixyError('Invalid .xlsx file: missing xl/workbook.xml.', {
      code: 'INVALID_OFFICE_FILE',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const wb = parseWorkbook(decodeUtf8(wbBytes));
  const rels = parseRels(files['xl/_rels/workbook.xml.rels'] ? decodeUtf8(files['xl/_rels/workbook.xml.rels']) : undefined);
  const sharedStrings = parseSharedStrings(files['xl/sharedStrings.xml'] ? decodeUtf8(files['xl/sharedStrings.xml']) : undefined);
  const dateStyles = parseDateStyleIndices(files['xl/styles.xml'] ? decodeUtf8(files['xl/styles.xml']) : undefined);

  const sheetNames = wb.sheets.map((s) => s.name);
  let targetSheets = wb.sheets;
  if (opts.sheet !== undefined) {
    const idx = Number(opts.sheet);
    const byName = wb.sheets.filter((s) => s.name === opts.sheet);
    if (byName.length > 0) {
      targetSheets = byName;
    } else if (Number.isInteger(idx) && idx >= 1 && idx <= wb.sheets.length) {
      targetSheets = [wb.sheets[idx - 1]];
    } else {
      throw new PixyError(`Sheet "${opts.sheet}" not found. Available: ${sheetNames.join(', ')}`, {
        code: 'SHEET_NOT_FOUND',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
  }

  const sheets: XlsxSheetData[] = [];
  for (const s of targetSheets) {
    const rel = rels.get(s.rId);
    if (!rel) continue;
    const target = rel.target.replace(/^\/+/, '');
    const zipPath = path.posix.normalize(target.startsWith('xl/') ? target : `xl/${target}`);
    const sheetBytes = files[zipPath];
    if (!sheetBytes) continue;

    const { rows, colCount } = parseWorksheetRows(decodeUtf8(sheetBytes), sharedStrings, dateStyles, wb.date1904);
    const objects: Record<string, CellValue>[] = [];
    if (rows.length > 1) {
      const headers = rows[0].map((h, i) => (h !== null && String(h).trim() ? String(h).trim() : `col_${i + 1}`));
      for (let r = 1; r < rows.length; r++) {
        const obj: Record<string, CellValue> = {};
        for (let c = 0; c < headers.length; c++) {
          obj[headers[c]] = rows[r][c] ?? null;
        }
        objects.push(obj);
      }
    }

    sheets.push({
      name: s.name,
      rowCount: rows.length,
      colCount,
      rows,
      objects,
    });
  }

  return { sheetNames, sheets };
}

// ============================================================================
// PPTX -> Markdown / Slides
// ============================================================================

export interface PptxSlideData {
  index: number;
  text: string;
  notes: string;
}

export interface PptxExtractResult {
  markdown: string;
  slideCount: number;
  notesCount: number;
  slides: PptxSlideData[];
}

function extractDrawingParagraphs(xml: string): string {
  const paragraphs: string[] = [];
  let inParagraph = false;
  let inText = false;
  let pBuf = '';

  const parser = createSafeParser();
  parser.on('opentag', (node) => {
    if (node.name === 'a:p') {
      inParagraph = true;
      pBuf = '';
    } else if (inParagraph && node.name === 'a:t') {
      inText = true;
    } else if (inParagraph && node.name === 'a:br') {
      pBuf += '\n';
    } else if (inParagraph && node.name === 'a:tab') {
      pBuf += '\t';
    }
  });
  parser.on('text', (txt) => {
    if (inText && inParagraph) pBuf += txt;
  });
  parser.on('closetag', (node) => {
    if (node.name === 'a:t') {
      inText = false;
    } else if (node.name === 'a:p' && inParagraph) {
      inParagraph = false;
      const trimmed = pBuf.trim();
      if (trimmed) paragraphs.push(trimmed);
    }
  });
  parser.write(xml).close();
  return paragraphs.join('\n\n');
}

function parsePresentationSlideRIds(xml: string): string[] {
  const rIds: string[] = [];
  const parser = createSafeParser();
  parser.on('opentag', (node) => {
    if (node.name === 'p:sldId') {
      const rId = getAttr(node.attributes, 'id');
      if (rId) rIds.push(rId);
    }
  });
  parser.write(xml).close();
  return rIds;
}

function resolvePptZipPath(baseDir: string, target: string): string {
  const cleaned = target.replace(/^\/+/, '');
  if (cleaned.startsWith('ppt/')) return path.posix.normalize(cleaned);
  return path.posix.normalize(path.posix.join(baseDir, cleaned));
}

export function extractPptxMarkdown(buf: Buffer): PptxExtractResult {
  const files = safeUnzip(buf);
  const presBytes = files['ppt/presentation.xml'];
  if (!presBytes) {
    throw new PixyError('Invalid .pptx file: missing ppt/presentation.xml.', {
      code: 'INVALID_OFFICE_FILE',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const presRels = parseRels(
    files['ppt/_rels/presentation.xml.rels'] ? decodeUtf8(files['ppt/_rels/presentation.xml.rels']) : undefined
  );
  const slideRIds = parsePresentationSlideRIds(decodeUtf8(presBytes));

  let slidePaths: string[] = [];
  for (const rId of slideRIds) {
    const rel = presRels.get(rId);
    if (!rel) continue;
    const zipPath = resolvePptZipPath('ppt', rel.target);
    if (files[zipPath]) slidePaths.push(zipPath);
  }

  if (slidePaths.length === 0) {
    slidePaths = Object.keys(files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        return na - nb;
      });
  }

  const slides: PptxSlideData[] = [];
  const mdBlocks: string[] = [];
  let notesCount = 0;

  for (let i = 0; i < slidePaths.length; i++) {
    const slidePath = slidePaths[i];
    const slideText = extractDrawingParagraphs(decodeUtf8(files[slidePath]));

    const slideName = path.posix.basename(slidePath);
    const slideDir = path.posix.dirname(slidePath);
    const relsPath = path.posix.join(slideDir, '_rels', `${slideName}.rels`);
    const slideRels = parseRels(files[relsPath] ? decodeUtf8(files[relsPath]) : undefined);

    let notesText = '';
    for (const rel of slideRels.values()) {
      if (rel.type.toLowerCase().includes('notesslide') || rel.target.toLowerCase().includes('notesslide')) {
        const notesPath = resolvePptZipPath(slideDir, rel.target);
        if (files[notesPath]) {
          notesText = extractDrawingParagraphs(decodeUtf8(files[notesPath]));
          break;
        }
      }
    }

    if (notesText) notesCount++;
    const index = i + 1;
    slides.push({ index, text: slideText, notes: notesText });

    const parts: string[] = [`## Slide ${index}`];
    if (slideText) parts.push(slideText);
    if (notesText) {
      const formattedNotes = notesText.replace(/\n+/g, '\n> ');
      parts.push(`> Notes: ${formattedNotes}`);
    }
    mdBlocks.push(parts.join('\n\n'));
  }

  return {
    markdown: mdBlocks.join('\n\n') + (mdBlocks.length > 0 ? '\n' : ''),
    slideCount: slides.length,
    notesCount,
    slides,
  };
}
