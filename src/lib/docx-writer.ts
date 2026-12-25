import { zipSync } from 'fflate';
import { BlockNode, InlineNode, parseMarkdown } from './markdown.js';

function escapeXml(raw: string): string {
  // Strip illegal XML 1.0 control characters before escaping
  const clean = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  return clean
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  linkColor?: boolean;
}

function renderRunXml(text: string, style: RunStyle = {}): string {
  // Element order follows the OOXML schema, which strict readers enforce
  const rPrParts: string[] = [];
  if (style.code) rPrParts.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>');
  if (style.bold) rPrParts.push('<w:b/>');
  if (style.italic) rPrParts.push('<w:i/>');
  if (style.strike) rPrParts.push('<w:strike/>');
  if (style.linkColor) {
    rPrParts.push('<w:color w:val="0369A1"/>');
    rPrParts.push('<w:u w:val="single"/>');
  }
  if (style.code) rPrParts.push('<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>');
  const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : '';
  return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

interface HyperlinkRel {
  id: string;
  url: string;
}

function renderInlinesXml(
  inlines: InlineNode[],
  rels: HyperlinkRel[],
  inherited: RunStyle = {}
): string {
  return inlines
    .map((node) => {
      if (node.type === 'text') {
        return renderRunXml(node.text, inherited);
      }
      if (node.type === 'code') {
        return renderRunXml(node.text, { ...inherited, code: true });
      }
      if (node.type === 'bold') {
        return renderInlinesXml(node.children, rels, { ...inherited, bold: true });
      }
      if (node.type === 'italic') {
        return renderInlinesXml(node.children, rels, { ...inherited, italic: true });
      }
      if (node.type === 'strike') {
        return renderInlinesXml(node.children, rels, { ...inherited, strike: true });
      }
      if (node.type === 'link') {
        const id = `rId${rels.length + 2}`;
        rels.push({ id, url: node.url });
        const inner = renderRunXml(node.label || node.url, { ...inherited, linkColor: true });
        return `<w:hyperlink r:id="${escapeXml(id)}">${inner}</w:hyperlink>`;
      }
      return '';
    })
    .join('');
}

function renderParagraphXml(innerXml: string, pPrXml = ''): string {
  const pPr = pPrXml ? `<w:pPr>${pPrXml}</w:pPr>` : '';
  return `<w:p>${pPr}${innerXml}</w:p>`;
}

function renderTableXml(
  headers: InlineNode[][],
  rows: InlineNode[][][],
  rels: HyperlinkRel[]
): string {
  const allRows = [
    { cells: headers, isHeader: true },
    ...rows.map((r) => ({ cells: r, isHeader: false })),
  ];
  const trXml = allRows
    .map(({ cells, isHeader }) => {
      const tcXml = cells
        .map((cellInlines) => {
          const runXml = renderInlinesXml(cellInlines, rels, isHeader ? { bold: true } : {});
          const shd = isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/>' : '';
          return `<w:tc><w:tcPr>${shd}</w:tcPr>${renderParagraphXml(runXml, '<w:spacing w:before="40" w:after="40"/>')}</w:tc>`;
        })
        .join('');
      return `<w:tr>${tcXml}</w:tr>`;
    })
    .join('');

  return `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders></w:tblPr><w:tblGrid>${'<w:gridCol/>'.repeat(headers.length)}</w:tblGrid>${trXml}</w:tbl>`;
}

function renderBlockXml(block: BlockNode, rels: HyperlinkRel[]): string {
  if (block.type === 'heading') {
    const level = Math.max(1, Math.min(6, block.level));
    const inner = renderInlinesXml(block.inlines, rels);
    return renderParagraphXml(inner, `<w:pStyle w:val="Heading${level}"/><w:spacing w:before="200" w:after="80"/>`);
  }
  if (block.type === 'paragraph') {
    return renderParagraphXml(renderInlinesXml(block.inlines, rels), '<w:spacing w:after="120"/>');
  }
  if (block.type === 'blockquote') {
    return renderParagraphXml(
      renderInlinesXml(block.inlines, rels, { italic: true }),
      '<w:pBdr><w:left w:val="single" w:sz="12" w:space="12" w:color="94A3B8"/></w:pBdr><w:spacing w:after="120"/><w:ind w:left="480"/>'
    );
  }
  if (block.type === 'list') {
    return block.items
      .map((item) => {
        const inner = renderRunXml(`${item.marker} `) + renderInlinesXml(item.inlines, rels);
        return renderParagraphXml(inner, `<w:spacing w:after="60"/><w:ind w:left="${360 * (item.level + 1)}"/>`);
      })
      .join('');
  }
  if (block.type === 'code') {
    const codeLines = block.text.split('\n');
    const runs = codeLines
      .map((line, idx) => {
        const br = idx > 0 ? '<w:r><w:br/></w:r>' : '';
        return `${br}${renderRunXml(line, { code: true })}`;
      })
      .join('');
    return renderParagraphXml(
      runs,
      '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/><w:spacing w:before="80" w:after="120"/><w:ind w:left="240" w:right="240"/>'
    );
  }
  if (block.type === 'table') {
    return renderTableXml(block.headers, block.rows, rels);
  }
  if (block.type === 'hr') {
    return renderParagraphXml(
      '',
      '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr><w:spacing w:before="120" w:after="120"/>'
    );
  }
  return '';
}

function buildStylesXml(): string {
  const headingDefs = [
    { id: 'Heading1', name: 'heading 1', sz: 36 },
    { id: 'Heading2', name: 'heading 2', sz: 28 },
    { id: 'Heading3', name: 'heading 3', sz: 24 },
    { id: 'Heading4', name: 'heading 4', sz: 22 },
    { id: 'Heading5', name: 'heading 5', sz: 20 },
    { id: 'Heading6', name: 'heading 6', sz: 20 },
  ]
    .map(
      (h) =>
        `<w:style w:type="paragraph" w:styleId="${h.id}"><w:name w:val="${h.name}"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="${h.sz}"/><w:szCs w:val="${h.sz}"/></w:rPr></w:style>`
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>
  </w:style>
  ${headingDefs}
</w:styles>`;
}

export function buildDocxFromMarkdown(markdown: string, opts: { title?: string } = {}): Buffer {
  const blocks = parseMarkdown(markdown);
  if (opts.title && !blocks.some((b) => b.type === 'heading' && b.level === 1)) {
    blocks.unshift({ type: 'heading', level: 1, inlines: [{ type: 'text', text: opts.title }] });
  }

  const rels: HyperlinkRel[] = [];
  const bodyXml = blocks.map((b) => renderBlockXml(b, rels)).join('');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyXml}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  ${rels
    .map(
      (r) =>
        `<Relationship Id="${escapeXml(r.id)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(r.url)}" TargetMode="External"/>`
    )
    .join('\n  ')}
</Relationships>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const enc = new TextEncoder();
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': enc.encode(contentTypesXml),
      '_rels/.rels': enc.encode(rootRelsXml),
      'word/_rels/document.xml.rels': enc.encode(docRelsXml),
      'word/styles.xml': enc.encode(buildStylesXml()),
      'word/document.xml': enc.encode(documentXml),
    })
  );
}
