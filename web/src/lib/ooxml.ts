import { unzipSync } from 'fflate';

const decoder = new TextDecoder();

export interface DocxExtractResult {
  markdown: string;
  paragraphCount: number;
  tableCount: number;
}

export type CellValue = string | number | boolean | null;

export interface XlsxSheetData {
  name: string;
  rows: CellValue[][];
  headers: string[];
  records: Record<string, CellValue>[];
}

export interface XlsxExtractResult {
  sheets: XlsxSheetData[];
}

function safeUnzip(bytes: Uint8Array, maxBytes = 200 * 1024 * 1024): Record<string, Uint8Array> {
  let count = 0;
  let declared = 0;
  const files = unzipSync(bytes, {
    filter(file) {
      count++;
      declared += file.originalSize ?? 0;
      if (count > 20_000 || declared > maxBytes) {
        throw new Error('Office archive exceeds safety limits.');
      }
      return true;
    },
  });
  let total = 0;
  for (const data of Object.values(files)) {
    total += data.byteLength;
    if (total > maxBytes) throw new Error('Office archive exceeds safety limits.');
  }
  return files;
}

function parseXmlDoc(xml: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  const err = doc.querySelector('parsererror');
  if (err) {
    throw new Error('Malformed OOXML document.');
  }
  return doc;
}

function localName(el: Element): string {
  return el.localName || el.nodeName.split(':').pop() || el.nodeName;
}

function getAttr(el: Element, name: string): string | null {
  return el.getAttribute(name) ?? el.getAttribute(`w:${name}`) ?? el.getAttribute(`r:${name}`);
}

export function extractDocxBrowser(bytes: Uint8Array): DocxExtractResult {
  const files = safeUnzip(bytes);
  const docBytes = files['word/document.xml'];
  if (!docBytes) {
    throw new Error('Missing word/document.xml — not a valid .docx file.');
  }

  const doc = parseXmlDoc(decoder.decode(docBytes));
  const body = Array.from(doc.getElementsByTagName('*')).find((el) => localName(el) === 'body');
  if (!body) {
    return { markdown: '', paragraphCount: 0, tableCount: 0 };
  }

  const blocks: string[] = [];
  let paragraphCount = 0;
  let tableCount = 0;

  const extractRunText = (p: Element): string => {
    const parts: string[] = [];
    const walk = (node: Element) => {
      for (const child of Array.from(node.children)) {
        const ln = localName(child);
        if (ln === 'r') {
          const rPr = Array.from(child.children).find((c) => localName(c) === 'rPr');
          const bold = rPr ? Array.from(rPr.children).some((c) => localName(c) === 'b') : false;
          const italic = rPr ? Array.from(rPr.children).some((c) => localName(c) === 'i') : false;
          let runText = '';
          for (const rc of Array.from(child.children)) {
            const rcn = localName(rc);
            if (rcn === 't' || rcn === 'delText') runText += rc.textContent ?? '';
            else if (rcn === 'tab') runText += '\t';
            else if (rcn === 'br') runText += '\n';
          }
          if (runText) {
            if (bold && italic) parts.push(`***${runText}***`);
            else if (bold) parts.push(`**${runText}**`);
            else if (italic) parts.push(`*${runText}*`);
            else parts.push(runText);
          }
        } else if (ln === 'hyperlink') {
          walk(child);
        } else if (ln === 't') {
          parts.push(child.textContent ?? '');
        }
      }
    };
    walk(p);
    return parts.join('');
  };

  for (const child of Array.from(body.children)) {
    const ln = localName(child);
    if (ln === 'p') {
      paragraphCount++;
      const pPr = Array.from(child.children).find((c) => localName(c) === 'pPr');
      const pStyle = pPr ? Array.from(pPr.children).find((c) => localName(c) === 'pStyle') : undefined;
      const numPr = pPr ? Array.from(pPr.children).find((c) => localName(c) === 'numPr') : undefined;
      const styleVal = pStyle ? (getAttr(pStyle, 'val') ?? '') : '';
      const text = extractRunText(child).trim();
      if (!text) continue;

      const headingMatch = /^Heading([1-6])$/i.exec(styleVal);
      if (headingMatch) {
        blocks.push(`${'#'.repeat(Number(headingMatch[1]))} ${text}`);
      } else if (numPr) {
        blocks.push(`- ${text}`);
      } else {
        blocks.push(text);
      }
    } else if (ln === 'tbl') {
      tableCount++;
      const rows: string[][] = [];
      for (const tr of Array.from(child.children)) {
        if (localName(tr) !== 'tr') continue;
        const rowCells: string[] = [];
        for (const tc of Array.from(tr.children)) {
          if (localName(tc) !== 'tc') continue;
          const cellParts: string[] = [];
          for (const cp of Array.from(tc.children)) {
            if (localName(cp) === 'p') {
              const t = extractRunText(cp).trim();
              if (t) cellParts.push(t);
            }
          }
          rowCells.push(cellParts.join(' ').replace(/\|/g, '\\|'));
        }
        if (rowCells.length > 0) rows.push(rowCells);
      }
      if (rows.length > 0) {
        const colCount = Math.max(...rows.map((r) => r.length));
        const norm = rows.map((r) => {
          const copy = [...r];
          while (copy.length < colCount) copy.push('');
          return copy;
        });
        const mdLines = [
          `| ${norm[0].join(' | ')} |`,
          `| ${norm[0].map(() => '---').join(' | ')} |`,
          ...norm.slice(1).map((r) => `| ${r.join(' | ')} |`),
        ];
        blocks.push(mdLines.join('\n'));
      }
    }
  }

  return {
    markdown: blocks.join('\n\n'),
    paragraphCount,
    tableCount,
  };
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

export function extractXlsxBrowser(bytes: Uint8Array): XlsxExtractResult {
  const files = safeUnzip(bytes);
  const workbookBytes = files['xl/workbook.xml'];
  if (!workbookBytes) {
    throw new Error('Missing xl/workbook.xml — not a valid .xlsx file.');
  }

  const sharedStrings: string[] = [];
  const sstBytes = files['xl/sharedStrings.xml'];
  if (sstBytes) {
    const sstDoc = parseXmlDoc(decoder.decode(sstBytes));
    for (const si of Array.from(sstDoc.getElementsByTagName('*'))) {
      if (localName(si) === 'si') {
        const ts = Array.from(si.getElementsByTagName('*')).filter((el) => localName(el) === 't');
        sharedStrings.push(ts.map((t) => t.textContent ?? '').join(''));
      }
    }
  }

  const relsMap = new Map<string, string>();
  const relsBytes = files['xl/_rels/workbook.xml.rels'];
  if (relsBytes) {
    const relsDoc = parseXmlDoc(decoder.decode(relsBytes));
    for (const rel of Array.from(relsDoc.getElementsByTagName('*'))) {
      if (localName(rel) === 'Relationship') {
        const id = rel.getAttribute('Id');
        const target = rel.getAttribute('Target');
        if (id && target) {
          const norm = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
          relsMap.set(id, norm);
        }
      }
    }
  }

  const wbDoc = parseXmlDoc(decoder.decode(workbookBytes));
  const sheetNodes = Array.from(wbDoc.getElementsByTagName('*')).filter((el) => localName(el) === 'sheet');
  const sheets: XlsxSheetData[] = [];

  for (let i = 0; i < sheetNodes.length; i++) {
    const sNode = sheetNodes[i];
    const name = sNode.getAttribute('name') ?? `Sheet${i + 1}`;
    const rId = getAttr(sNode, 'id');
    const sheetPath = (rId && relsMap.get(rId)) || `xl/worksheets/sheet${i + 1}.xml`;
    const sheetBytes = files[sheetPath];
    if (!sheetBytes) continue;

    const sheetDoc = parseXmlDoc(decoder.decode(sheetBytes));
    const rowNodes = Array.from(sheetDoc.getElementsByTagName('*')).filter((el) => localName(el) === 'row');
    const rows: CellValue[][] = [];

    for (const rNode of rowNodes) {
      const row: CellValue[] = [];
      const cells = Array.from(rNode.children).filter((c) => localName(c) === 'c');
      for (const c of cells) {
        const ref = c.getAttribute('r') ?? '';
        const colIdx = ref ? colRefToIndex(ref) : row.length;
        while (row.length < colIdx) row.push(null);

        const type = c.getAttribute('t') ?? 'n';
        const vNode = Array.from(c.children).find((ch) => localName(ch) === 'v');
        const isNode = Array.from(c.children).find((ch) => localName(ch) === 'is');

        let val: CellValue = null;
        if (type === 's' && vNode) {
          const idx = Number(vNode.textContent ?? '-1');
          val = sharedStrings[idx] ?? '';
        } else if (type === 'inlineStr' && isNode) {
          val = isNode.textContent ?? '';
        } else if (type === 'b' && vNode) {
          val = vNode.textContent === '1' || vNode.textContent === 'true';
        } else if (type === 'str' || type === 'e') {
          val = vNode?.textContent ?? '';
        } else if (vNode && vNode.textContent !== null && vNode.textContent !== '') {
          const num = Number(vNode.textContent);
          val = Number.isNaN(num) ? vNode.textContent : num;
        }
        row[colIdx] = val;
      }
      rows.push(row);
    }

    const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
    for (const r of rows) {
      while (r.length < maxCols) r.push(null);
    }

    const headers = (rows[0] ?? []).map((cell, idx) => (cell !== null && String(cell).trim() ? String(cell).trim() : `col_${idx + 1}`));
    const records = rows.slice(1).map((r) => {
      const rec: Record<string, CellValue> = {};
      headers.forEach((h, idx) => {
        rec[h] = r[idx] ?? null;
      });
      return rec;
    });

    sheets.push({ name, rows, headers, records });
  }

  return { sheets };
}
