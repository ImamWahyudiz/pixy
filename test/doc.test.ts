import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { strFromU8, unzipSync, zipSync } from 'fflate';

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve('dist/index.js');

async function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], { encoding: 'utf8' });
    return { code: 0, stdout: res.stdout, stderr: res.stderr };
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
    };
  }
}

function buildMinimalPdf(text: string): Buffer {
  const streamContent = `BT\n/F1 18 Tf\n72 720 Td\n(${text.replace(/[()\\]/g, '\\$&')}) Tj\nET`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'ascii')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'ascii'));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, 'ascii');
  out += `xref\n0 ${objects.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'ascii');
}

function buildMinimalDocx(): Buffer {
  const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Project Spec</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t xml:space="preserve">Hello </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Pixy </w:t></w:r>
      <w:hyperlink r:id="rId1"><w:r><w:t>Docs</w:t></w:r></w:hyperlink>
    </w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>Key</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Val</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>v</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2.0</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/>
</Relationships>`;

  const enc = new TextEncoder();
  return Buffer.from(
    zipSync({
      'word/document.xml': enc.encode(docXml),
      'word/_rels/document.xml.rels': enc.encode(relsXml),
    })
  );
}

function buildMinimalXlsx(): Buffer {
  const wbXml = `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;
  const sstXml = `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Item</t></si><si><t>Date</t></si><si><t>Amount</t></si><si><t>Widget</t></si></sst>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs>
</styleSheet>`;
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
    <row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" s="1"><v>45292</v></c><c r="C2"><v>42.5</v></c></row>
  </sheetData>
</worksheet>`;

  const enc = new TextEncoder();
  return Buffer.from(
    zipSync({
      'xl/workbook.xml': enc.encode(wbXml),
      'xl/_rels/workbook.xml.rels': enc.encode(relsXml),
      'xl/sharedStrings.xml': enc.encode(sstXml),
      'xl/styles.xml': enc.encode(stylesXml),
      'xl/worksheets/sheet1.xml': enc.encode(sheetXml),
    })
  );
}

describe('doc domain commands', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-doc-test-'));
    tempDirs.push(dir);
    return dir;
  }

  after(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('doc pdf-info and pdf-extract read metadata and per-page text', async () => {
    const dir = await makeTempDir();
    const pdfPath = path.join(dir, 'sample.pdf');
    await fs.writeFile(pdfPath, buildMinimalPdf('Hello Pixy PDF'));

    const infoRes = await runCli(['doc', 'pdf-info', pdfPath, '--json']);
    assert.equal(infoRes.code, 0, infoRes.stderr);
    const infoJson = JSON.parse(infoRes.stdout);
    assert.equal(infoJson.data.numPages, 1);
    assert.equal(infoJson.data.textPages, 1);

    const extRes = await runCli(['doc', 'pdf-extract', pdfPath, '--pages', '1', '--json']);
    assert.equal(extRes.code, 0, extRes.stderr);
    const extJson = JSON.parse(extRes.stdout);
    assert.match(extJson.data.pages[0].text, /Hello Pixy PDF/);
  });

  it('doc pdf-render fails cleanly with exit code 3 when pack is missing', async () => {
    const dir = await makeTempDir();
    const pdfPath = path.join(dir, 'sample.pdf');
    await fs.writeFile(pdfPath, buildMinimalPdf('Page 1'));

    const res = await runCli(['doc', 'pdf-render', pdfPath, '--json']);
    assert.equal(res.code, 3);
    const json = JSON.parse(res.stdout);
    assert.equal(json.error.code, 'PACK_NOT_INSTALLED');
    assert.match(json.error.hint, /pixy pack install pdf-render/);
  });

  it('doc office-extract converts .docx to Markdown and .xlsx to JSON/CSV with dates', async () => {
    const dir = await makeTempDir();
    const docxPath = path.join(dir, 'spec.docx');
    const xlsxPath = path.join(dir, 'sales.xlsx');
    await fs.writeFile(docxPath, buildMinimalDocx());
    await fs.writeFile(xlsxPath, buildMinimalXlsx());

    const docxRes = await runCli(['doc', 'office-extract', docxPath, '--json']);
    assert.equal(docxRes.code, 0, docxRes.stderr);
    const md = JSON.parse(docxRes.stdout).data.markdown as string;
    assert.match(md, /^# Project Spec/m);
    assert.match(md, /\*\*Pixy\*\* \[Docs\]/);
    assert.match(md, /\[Docs\]\(https:\/\/example\.com\)/);
    assert.match(md, /\| Key \| Val \|/);

    const xlsxRes = await runCli(['doc', 'office-extract', xlsxPath, '--json']);
    assert.equal(xlsxRes.code, 0, xlsxRes.stderr);
    const sheet = JSON.parse(xlsxRes.stdout).data.sheets[0];
    assert.equal(sheet.name, 'Sales');
    assert.equal(sheet.objects[0].Item, 'Widget');
    assert.equal(sheet.objects[0].Date, '2024-01-01');
    assert.equal(sheet.objects[0].Amount, 42.5);

    const badFmtRes = await runCli(['doc', 'office-extract', xlsxPath, '-f', 'markdown', '--json']);
    assert.equal(badFmtRes.code, 1);
    assert.equal(JSON.parse(badFmtRes.stdout).error.code, 'INVALID_OPTION');

    const corruptDocx = path.join(dir, 'corrupt.docx');
    await fs.writeFile(corruptDocx, 'not a zip file', 'utf8');
    const badDocxRes = await runCli(['doc', 'office-extract', corruptDocx, '--json']);
    assert.equal(badDocxRes.code, 1);
    assert.equal(JSON.parse(badDocxRes.stdout).error.code, 'INVALID_OFFICE_FILE');
  });

  it('doc md-convert strips scripts and converts HTML tables to GFM Markdown', async () => {
    const dir = await makeTempDir();
    const htmlPath = path.join(dir, 'page.html');
    await fs.writeFile(
      htmlPath,
      `<html><head><title>Guide</title><script>alert(1)</script></head><body><main><h1>Hello</h1><p>World</p><a href="https://empty.example.com"><svg></svg></a><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></main></body></html>`,
      'utf8'
    );

    const res = await runCli(['doc', 'md-convert', htmlPath, '--json']);
    assert.equal(res.code, 0, res.stderr);
    const data = JSON.parse(res.stdout).data;
    const md = data.markdown as string;
    assert.equal(data.title, 'Guide');
    assert.ok(!md.includes('alert(1)'));
    assert.ok(!md.includes('empty.example.com'));
    assert.match(md, /# Hello/);
    assert.match(md, /\| A \| B \|/);

    const fullHtmlPath = path.join(dir, 'full.html');
    await fs.writeFile(
      fullHtmlPath,
      '<html><body><nav><p>Nav Link</p></nav><main><h1>Core</h1></main></body></html>',
      'utf8'
    );
    const fullRes = await runCli(['doc', 'md-convert', fullHtmlPath, '--full-page', '--json']);
    assert.equal(fullRes.code, 0);
    const fullMd = JSON.parse(fullRes.stdout).data.markdown as string;
    assert.match(fullMd, /Nav Link/);
    assert.match(fullMd, /# Core/);
  });

  it('doc office-extract converts .pptx slides and speaker notes to Markdown and JSON', async () => {
    const dir = await makeTempDir();
    const pptxPath = path.join(dir, 'deck.pptx');

    const presXml = `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId1"/>
    <p:sldId id="257" r:id="rId2"/>
  </p:sldIdLst>
</p:presentation>`;
    const presRels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
</Relationships>`;
    const slide1 = `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Intro Slide</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:sld>`;
    const slide2 = `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Architecture</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:sld>`;
    const slide1Rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`;
    const notes1 = `<?xml version="1.0" encoding="UTF-8"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Mention Q4 metrics</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:notes>`;

    const zipBytes = zipSync({
      'ppt/presentation.xml': Buffer.from(presXml, 'utf8'),
      'ppt/_rels/presentation.xml.rels': Buffer.from(presRels, 'utf8'),
      'ppt/slides/slide1.xml': Buffer.from(slide1, 'utf8'),
      'ppt/slides/slide2.xml': Buffer.from(slide2, 'utf8'),
      'ppt/slides/_rels/slide1.xml.rels': Buffer.from(slide1Rels, 'utf8'),
      'ppt/notesSlides/notesSlide1.xml': Buffer.from(notes1, 'utf8'),
    });
    await fs.writeFile(pptxPath, Buffer.from(zipBytes));

    const res = await runCli(['doc', 'office-extract', pptxPath, '--json']);
    assert.equal(res.code, 0, res.stderr);
    const data = JSON.parse(res.stdout).data;
    assert.equal(data.kind, 'pptx');
    assert.equal(data.slideCount, 2);
    assert.equal(data.notesCount, 1);
    assert.match(data.markdown, /## Slide 1/);
    assert.match(data.markdown, /Intro Slide/);
    assert.match(data.markdown, /> Notes: Mention Q4 metrics/);
    assert.match(data.markdown, /## Slide 2/);
    assert.match(data.markdown, /Architecture/);
  });

  it('doc pdf-pages merges and splits PDFs offline', async () => {
    const dir = await makeTempDir();
    const pdf1 = path.join(dir, 'one.pdf');
    const pdf2 = path.join(dir, 'two.pdf');
    const merged = path.join(dir, 'merged.pdf');
    const pageTwoOnly = path.join(dir, 'p2.pdf');
    const eachDir = path.join(dir, 'each');

    await fs.writeFile(pdf1, buildMinimalPdf('Page One'));
    await fs.writeFile(pdf2, buildMinimalPdf('Page Two'));

    const mergeRes = await runCli(['doc', 'pdf-pages', 'merge', pdf1, pdf2, '-o', merged, '--json']);
    assert.equal(mergeRes.code, 0, mergeRes.stderr);
    assert.equal(JSON.parse(mergeRes.stdout).data.totalPages, 2);

    const infoMerged = await runCli(['doc', 'pdf-info', merged, '--json']);
    assert.equal(infoMerged.code, 0);
    assert.equal(JSON.parse(infoMerged.stdout).data.numPages, 2);

    const splitRes = await runCli(['doc', 'pdf-pages', 'split', merged, '--pages', '2', '-o', pageTwoOnly, '--json']);
    assert.equal(splitRes.code, 0, splitRes.stderr);
    assert.equal(JSON.parse(splitRes.stdout).data.pageCount, 1);

    const extractRes = await runCli(['doc', 'pdf-extract', pageTwoOnly, '--json']);
    assert.equal(extractRes.code, 0);
    assert.match(JSON.parse(extractRes.stdout).data.pages[0].text, /Page Two/);

    const eachRes = await runCli(['doc', 'pdf-pages', 'split', merged, '--each', '-o', eachDir, '--json']);
    assert.equal(eachRes.code, 0, eachRes.stderr);
    const eachOutputs = JSON.parse(eachRes.stdout).data.outputs as { page: number; path: string }[];
    assert.equal(eachOutputs.length, 2);
  });

  it('doc bib converts .bib and .ris to CSV/JSON with DOI and title+year deduplication', async () => {
    const dir = await makeTempDir();
    const bibPath = path.join(dir, 'scopus.bib');
    const risPath = path.join(dir, 'ieee.ris');
    const csvOut = path.join(dir, 'merged.csv');

    await fs.writeFile(
      bibPath,
      [
        '@article{smith2024slr,',
        '  title = {{Automated SLR Screening with LLMs}},',
        '  author = {Alice Smith and Bob Jones},',
        '  journal = {Journal of Software Engineering},',
        '  year = {2024},',
        '  doi = {https://doi.org/10.1000/XYZ.1},',
        '  keywords = {SLR, LLM}',
        '}',
        '@inproceedings{doe2023no_doi,',
        '  title = {Manual Screening Guidelines},',
        '  author = {Jane Doe},',
        '  booktitle = {ICSE},',
        '  year = {2023}',
        '}',
      ].join('\n'),
      'utf8'
    );

    await fs.writeFile(
      risPath,
      [
        'TY  - JOUR',
        'ID  - ieee1',
        'TI  - Automated SLR Screening with LLMs',
        'AU  - Smith, Alice',
        'AU  - Jones, Bob',
        'PY  - 2024/05/01',
        'JF  - Journal of Software Engineering',
        'DO  - 10.1000/xyz.1',
        'KW  - SLR',
        'ER  - ',
        'TY  - CONF',
        'TI  - Manual Screening Guidelines',
        'AU  - Doe, Jane',
        'PY  - 2023',
        'ER  - ',
      ].join('\n'),
      'utf8'
    );

    const doiRes = await runCli(['doc', 'bib', bibPath, risPath, '-o', csvOut, '--json']);
    assert.equal(doiRes.code, 0, doiRes.stderr);
    const doiData = JSON.parse(doiRes.stdout).data;
    assert.equal(doiData.totalInput, 4);
    assert.equal(doiData.uniqueCount, 3);
    assert.equal(doiData.duplicatesRemoved, 1);
    assert.deepEqual(doiData.duplicateDois, ['10.1000/xyz.1']);
    const csvText = await fs.readFile(csvOut, 'utf8');
    assert.match(csvText, /Automated SLR Screening with LLMs/);
    assert.match(csvText, /10\.1000\/xyz\.1/);

    const titleRes = await runCli(['doc', 'bib', bibPath, risPath, '--dedupe', 'doi-title', '-f', 'json', '--json']);
    assert.equal(titleRes.code, 0, titleRes.stderr);
    const titleData = JSON.parse(titleRes.stdout).data;
    assert.equal(titleData.uniqueCount, 2);
    assert.equal(titleData.duplicatesRemoved, 2);

    const noneRes = await runCli(['doc', 'bib', bibPath, risPath, '--dedupe', 'none', '-f', 'json', '--json']);
    assert.equal(noneRes.code, 0, noneRes.stderr);
    assert.equal(JSON.parse(noneRes.stdout).data.uniqueCount, 4);
  });

  it('doc xlsx-create builds single and multi-sheet XLSX from CSV and JSON and round-trips via office-extract', async () => {
    const dir = await makeTempDir();
    const csv1 = path.join(dir, 'screening.csv');
    const csv2 = path.join(dir, 'excluded.csv');
    const jsonFile = path.join(dir, 'metrics.json');
    const multiOut = path.join(dir, 'slr.xlsx');
    const jsonOut = path.join(dir, 'metrics.xlsx');

    await fs.writeFile(csv1, 'DOI,Title,Year,Included\n10.1000/a,Paper A,2024,true\n10.1000/b,Paper B,2023,false\n', 'utf8');
    await fs.writeFile(csv2, 'DOI,Reason\n10.1000/c,Duplicate\n', 'utf8');
    await fs.writeFile(
      jsonFile,
      JSON.stringify([
        { stage: 'Identified', count: 120 },
        { stage: 'Included', count: 18 },
      ]),
      'utf8'
    );

    const multiRes = await runCli(['doc', 'xlsx-create', csv1, csv2, '-o', multiOut, '--json']);
    assert.equal(multiRes.code, 0, multiRes.stderr);
    const multiData = JSON.parse(multiRes.stdout).data;
    assert.equal(multiData.sheetCount, 2);

    const extRes = await runCli(['doc', 'office-extract', multiOut, '--json']);
    assert.equal(extRes.code, 0, extRes.stderr);
    const extData = JSON.parse(extRes.stdout).data;
    assert.deepEqual(extData.sheetNames, ['screening', 'excluded']);
    assert.equal(extData.sheets[0].objects[0].DOI, '10.1000/a');
    assert.equal(extData.sheets[0].objects[0].Year, 2024);
    assert.equal(extData.sheets[0].objects[0].Included, true);
    assert.equal(extData.sheets[1].objects[0].Reason, 'Duplicate');

    const jsonRes = await runCli(['doc', 'xlsx-create', jsonFile, '--sheet-name', 'PRISMA', '-o', jsonOut, '--json']);
    assert.equal(jsonRes.code, 0, jsonRes.stderr);
    const jsonExt = await runCli(['doc', 'office-extract', jsonOut, '--json']);
    assert.equal(JSON.parse(jsonExt.stdout).data.sheetNames[0], 'PRISMA');
    assert.equal(JSON.parse(jsonExt.stdout).data.sheets[0].objects[1].count, 18);
  });

  it('doc convert converts Markdown, HTML, DOCX, and PDF to DOCX and PDF offline', async () => {
    const dir = await makeTempDir();
    const mdPath = path.join(dir, 'report.md');
    const htmlPath = path.join(dir, 'page.html');
    const outDocx = path.join(dir, 'report.docx');
    const outPdf = path.join(dir, 'report.pdf');
    const htmlPdf = path.join(dir, 'page.pdf');
    const docxToPdf = path.join(dir, 'from-docx.pdf');
    const pdfToDocx = path.join(dir, 'from-pdf.docx');

    await fs.writeFile(
      mdPath,
      [
        '# SLR Screening Report',
        '',
        'Summary with **bold**, *italic*, `inline`, and [link](https://example.com).',
        '',
        '- Item one',
        '- Item two',
        '',
        '| Study | Decision |',
        '| --- | --- |',
        '| Smith 2024 | Include |',
        '',
        '> Note with Unicode — dash and “quotes”.',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(htmlPath, '<html><head><title>Web Doc</title></head><body><main><p>Hello HTML</p></main></body></html>', 'utf8');

    const mdToDocxRes = await runCli(['doc', 'convert', mdPath, '--to', 'docx', '-o', outDocx, '--json']);
    assert.equal(mdToDocxRes.code, 0, mdToDocxRes.stderr);
    const extractDocxRes = await runCli(['doc', 'office-extract', outDocx, '--json']);
    assert.equal(extractDocxRes.code, 0);
    const extractedMd = JSON.parse(extractDocxRes.stdout).data.markdown as string;
    assert.match(extractedMd, /# SLR Screening Report/);
    assert.match(extractedMd, /\| \*\*Study\*\* \| \*\*Decision\*\* \|/);
    assert.match(extractedMd, /\[link\]\(https:\/\/example\.com\)/);

    const mdToPdfRes = await runCli(['doc', 'convert', mdPath, '--to', 'pdf', '-o', outPdf, '--json']);
    assert.equal(mdToPdfRes.code, 0, mdToPdfRes.stderr);
    const pdfInfoRes = await runCli(['doc', 'pdf-info', outPdf, '--json']);
    assert.equal(pdfInfoRes.code, 0);
    assert.ok(JSON.parse(pdfInfoRes.stdout).data.numPages >= 1);
    const pdfExtRes = await runCli(['doc', 'pdf-extract', outPdf, '--json']);
    assert.match(JSON.parse(pdfExtRes.stdout).data.pages[0].text, /SLR Screening Report/);

    const htmlToPdfRes = await runCli(['doc', 'convert', htmlPath, '--to', 'pdf', '-o', htmlPdf, '--json']);
    assert.equal(htmlToPdfRes.code, 0, htmlToPdfRes.stderr);

    const d2pRes = await runCli(['doc', 'convert', outDocx, '--to', 'pdf', '-o', docxToPdf, '--json']);
    assert.equal(d2pRes.code, 0, d2pRes.stderr);

    const p2dRes = await runCli(['doc', 'convert', outPdf, '--to', 'docx', '-o', pdfToDocx, '--json']);
    assert.equal(p2dRes.code, 0, p2dRes.stderr);
    const p2dExtract = await runCli(['doc', 'office-extract', pdfToDocx, '--json']);
    assert.equal(p2dExtract.code, 0);
  });

  it('doc convert keeps underscores and code indentation, and warns about characters a PDF cannot show', async () => {
    const dir = await makeTempDir();
    const md = path.join(dir, 'ids.md');
    await fs.writeFile(md, 'user_id and order_id\n\n```\nif x:\n    go()\n```\n\n\u65e5\u672c\n', 'utf8');
    for (const to of ['docx', 'pdf']) {
      const out = path.join(dir, `ids.${to}`);
      const res = await runCli(['doc', 'convert', md, '--to', to, '-o', out, '--json']);
      assert.equal(res.code, 0, res.stdout);
      assert.equal(JSON.parse(res.stdout).warnings.length, to === 'pdf' ? 1 : 0);
      if (to === 'docx') {
        const xml = strFromU8(unzipSync(await fs.readFile(out))['word/document.xml']);
        assert.ok(xml.includes('user_id and order_id') && xml.includes('    go()') && xml.includes('\u65e5\u672c'));
      } else {
        const text = JSON.parse((await runCli(['doc', 'pdf-extract', out, '--json'])).stdout).data.pages[0].text;
        assert.match(text, /user_id and order_id/);
      }
    }
  });

  it('generated XLSX and DOCX declare the content types Office requires', async () => {
    const dir = await makeTempDir();
    const csv = path.join(dir, 'a.csv');
    const md = path.join(dir, 'a.md');
    await fs.writeFile(csv, 'name,n\nx,1\n', 'utf8');
    await fs.writeFile(md, '# T\n', 'utf8');
    const xlsx = path.join(dir, 'a.xlsx');
    const docx = path.join(dir, 'a.docx');
    const xlsxRes = await runCli(['doc', 'xlsx-create', csv, '-o', xlsx, '--json']);
    assert.equal(xlsxRes.code, 0, xlsxRes.stdout);
    const docxRes = await runCli(['doc', 'convert', md, '--to', 'docx', '-o', docx, '--json']);
    assert.equal(docxRes.code, 0, docxRes.stdout);

    // Checked against the OPC spec, not with Pixy's own (lenient) reader: Excel refuses the file otherwise.
    for (const file of [xlsx, docx]) {
      const parts = unzipSync(await fs.readFile(file));
      const types = strFromU8(parts['[Content_Types].xml']);
      assert.match(
        types,
        /<Default Extension="rels" ContentType="application\/vnd\.openxmlformats-package\.relationships\+xml"\/>/
      );
      const overrides = Array.from(types.matchAll(/<Override PartName="\/([^"]+)"/g), (m) => m[1]);
      assert.ok(overrides.length > 0);
      for (const part of overrides) assert.ok(parts[part], `${part} is declared but missing in ${file}`);
    }
  });
});
