import { zipSync } from 'fflate';

export type XlsxCellValue = string | number | boolean | null | undefined;

export interface XlsxSheetInput {
  name: string;
  rows: XlsxCellValue[][];
}

export interface BuildXlsxOptions {
  freezeHeader?: boolean;
  autoFilter?: boolean;
}

function escapeXml(raw: string): string {
  const clean = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  return clean
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetters(colIdx: number): string {
  let n = colIdx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, idx) => {
    let base = raw.replace(/[\[\]:*?/\\]/g, '_').trim() || `Sheet${idx + 1}`;
    if (base.length > 31) base = base.slice(0, 31).trim();
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate.toLowerCase())) {
      const tag = ` (${suffix++})`;
      candidate = `${base.slice(0, Math.max(1, 31 - tag.length))}${tag}`;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

export function buildXlsx(sheets: XlsxSheetInput[], opts: BuildXlsxOptions = {}): Buffer {
  if (sheets.length === 0) {
    throw new Error('buildXlsx requires at least one sheet.');
  }

  const freezeHeader = opts.freezeHeader !== false;
  const autoFilter = opts.autoFilter !== false;
  const sheetNames = sanitizeSheetNames(sheets.map((s) => s.name));

  const sharedStrings: string[] = [];
  const sharedStringIndex = new Map<string, number>();
  const internString = (str: string): number => {
    const clean = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
    const existing = sharedStringIndex.get(clean);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(clean);
    sharedStringIndex.set(clean, idx);
    return idx;
  };

  const files: Record<string, Uint8Array> = {};
  const enc = new TextEncoder();

  const sheetOverrides: string[] = [];
  const workbookSheetsXml: string[] = [];
  const workbookRelsXml: string[] = [
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '<Relationship Id="rIdSst" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>',
  ];

  for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
    const sheet = sheets[sIdx];
    const sheetName = sheetNames[sIdx];
    const sheetNum = sIdx + 1;
    const rows = sheet.rows;
    const colCount = Math.max(1, ...rows.map((r) => r.length));
    const colWidths = Array.from({ length: colCount }, () => 10);

    const rowXmls: string[] = [];
    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx];
      const isHeader = rIdx === 0;
      const cellXmls: string[] = [];

      for (let cIdx = 0; cIdx < row.length; cIdx++) {
        const val = row[cIdx];
        if (val === null || val === undefined || val === '') continue;
        const ref = `${colIndexToLetters(cIdx)}${rIdx + 1}`;
        const styleAttr = isHeader ? ' s="1"' : '';
        const textLen = String(val).length;
        if (textLen + 3 > colWidths[cIdx]) {
          colWidths[cIdx] = Math.min(60, Math.max(8, textLen + 3));
        }

        if (typeof val === 'number' && Number.isFinite(val)) {
          cellXmls.push(`<c r="${ref}"${styleAttr}><v>${val}</v></c>`);
        } else if (typeof val === 'boolean') {
          cellXmls.push(`<c r="${ref}" t="b"${styleAttr}><v>${val ? 1 : 0}</v></c>`);
        } else {
          const sstIdx = internString(String(val));
          cellXmls.push(`<c r="${ref}" t="s"${styleAttr}><v>${sstIdx}</v></c>`);
        }
      }
      rowXmls.push(`<row r="${rIdx + 1}">${cellXmls.join('')}</row>`);
    }

    const colsXml = colWidths
      .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
      .join('');

    const sheetViewsXml =
      freezeHeader && rows.length > 0
        ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
        : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';

    const lastCol = colIndexToLetters(colCount - 1);
    const autoFilterXml =
      autoFilter && rows.length > 0 ? `<autoFilter ref="A1:${lastCol}${rows.length}"/>` : '';

    const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${sheetViewsXml}
  <cols>${colsXml}</cols>
  <sheetData>${rowXmls.join('')}</sheetData>
  ${autoFilterXml}
</worksheet>`;

    files[`xl/worksheets/sheet${sheetNum}.xml`] = enc.encode(worksheetXml);
    sheetOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${sheetNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    );
    workbookSheetsXml.push(
      `<sheet name="${escapeXml(sheetName)}" sheetId="${sheetNum}" r:id="rId${sheetNum}"/>`
    );
    workbookRelsXml.push(
      `<Relationship Id="rId${sheetNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNum}.xml"/>`
    );
  }

  const sstXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">
  ${sharedStrings.map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join('')}
</sst>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${workbookSheetsXml.join('')}</sheets>
</workbook>`;

  const workbookRelsDoc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${workbookRelsXml.join('\n  ')}
</Relationships>`;

  const rootRelsDoc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypesDoc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  ${sheetOverrides.join('\n  ')}
</Types>`;

  files['[Content_Types].xml'] = enc.encode(contentTypesDoc);
  files['_rels/.rels'] = enc.encode(rootRelsDoc);
  files['xl/workbook.xml'] = enc.encode(workbookXml);
  files['xl/_rels/workbook.xml.rels'] = enc.encode(workbookRelsDoc);
  files['xl/styles.xml'] = enc.encode(stylesXml);
  files['xl/sharedStrings.xml'] = enc.encode(sstXml);

  return Buffer.from(zipSync(files));
}
