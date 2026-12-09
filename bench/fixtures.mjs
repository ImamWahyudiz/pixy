// Deterministic fixtures for the agent benchmark. No network, no shared state.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { zipSync, strToU8 } from 'fflate';

export const FIXTURE_NAMES = [
  'photo.png',
  'logo.svg',
  'chart.mmd',
  'report.pdf',
  'notes.docx',
  'config.yaml',
  'users.json',
  'app.log',
];

/** Build every fixture inside `dir`, replacing whatever was there. */
export async function buildFixtures(dir) {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 120 });
  await mkdir(dir, { recursive: true });

  await writeFile(path.join(dir, 'photo.png'), await buildPhoto());
  await writeFile(path.join(dir, 'logo.svg'), SVG, 'utf8');
  await writeFile(path.join(dir, 'chart.mmd'), MERMAID, 'utf8');
  await writeFile(path.join(dir, 'report.pdf'), buildPdf());
  await writeFile(path.join(dir, 'notes.docx'), buildDocx());
  await writeFile(path.join(dir, 'config.yaml'), YAML, 'utf8');
  await writeFile(path.join(dir, 'users.json'), USERS, 'utf8');
  await writeFile(path.join(dir, 'app.log'), LOG, 'utf8');
}

/** 1920x1280 photo-ish PNG: gradient + deterministic noise, so it is big enough to matter. */
async function buildPhoto() {
  const width = 1920;
  const height = 1280;
  const raw = Buffer.alloc(width * height * 3);
  let seed = 42;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const noise = (rnd() * 32) | 0;
      raw[i] = Math.min(255, ((x * 255) / width) | 0) ^ noise;
      raw[i + 1] = Math.min(255, ((y * 255) / height) | 0) ^ noise;
      raw[i + 2] = 128 + ((noise - 16) & 0x3f);
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
}

/** Minimal, spec-correct single page PDF with extractable text. */
function buildPdf() {
  const content = [
    'BT /F1 24 Tf 72 720 Td (Quarterly Revenue Report 2026) Tj ET',
    'BT /F1 14 Tf 72 680 Td (Total revenue: 1,234,567 USD) Tj ET',
    'BT /F1 14 Tf 72 656 Td (Prepared for the board review.) Tj ET',
  ].join('\n');

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/** Minimal DOCX: heading, paragraph, bold run, and a 2x2 table. */
function buildDocx() {
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Release Notes 2.0</w:t></w:r></w:p>
    <w:p><w:r><w:t>Pixy now ships an offline registry that drives the CLI, the MCP server and the wizard.</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Breaking:</w:t></w:r><w:r><w:t xml:space="preserve"> the old </w:t></w:r><w:r><w:t>webpc</w:t></w:r><w:r><w:t xml:space="preserve"> alias is deprecated.</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>Domain</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Tools</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>data</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>7</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
    <w:sectPr/>
  </w:body>
</w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(contentTypes),
      '_rels/.rels': strToU8(rels),
      'word/document.xml': strToU8(documentXml),
    })
  );
}

const SVG = `<?xml version="1.0" encoding="UTF-8"?>
<!-- exported by a design tool, do not edit -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="512" height="512" viewBox="0 0 512 512" version="1.1">
  <metadata>
    <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description>logo</rdf:Description></rdf:RDF>
  </metadata>
  <defs>
    <linearGradient id="unused-gradient" x1="0.000000" y1="0.000000" x2="1.000000" y2="1.000000">
      <stop offset="0.000000" stop-color="#ff00ff"/>
    </linearGradient>
  </defs>
  <g id="layer-1" transform="translate(0.000000, 0.000000)">
    <rect x="32.000000" y="32.000000" width="448.000000" height="448.000000" rx="96.000000" fill="#0f172a"/>
    <path d="M128.000000 256.000000 L 256.000000 128.000000 L 384.000000 256.000000 L 256.000000 384.000000 Z" fill="#38bdf8" stroke="#e2e8f0" stroke-width="8.000000"/>
  </g>
</svg>`;

const MERMAID = `flowchart LR
  Agent[AI Agent] -->|discover| Catalog[Tool Registry]
  Catalog --> CLI[CLI]
  Catalog --> MCP[MCP Server]
  Catalog --> Wizard[Wizard]
  CLI --> Out[JSON + exit codes]
  MCP --> Out
`;

const YAML = `# deployment config
service:
  name: pixy-gateway
  port: 8080
  replicas: 3
  env:
    - name: NODE_ENV
      value: production
    - name: LOG_LEVEL
      value: info
features:
  compression: true
  ocr: false
limits:
  maxUploadMb: 25
  concurrency: 4
`;

const USERS = JSON.stringify(
  {
    generatedAt: '2026-01-01T00:00:00.000Z',
    users: [
      { id: 1, name: 'Ada', active: true, plan: 'pro', address: { city: 'Berlin' } },
      { id: 2, name: 'Grace', active: false, plan: 'free', address: { city: 'Arlington' } },
      { id: 3, name: 'Linus', active: true, plan: 'pro', address: { city: 'Portland' } },
      { id: 4, name: 'Margaret', active: true, plan: 'team', address: { city: 'Boston' } },
    ],
  },
  null,
  2
);

const LOG = `2026-01-04T10:00:00Z service started pid=4242
2026-01-04T10:00:01Z AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
2026-01-04T10:00:02Z OPENAI_API_KEY=sk-proj-9f8a7b6c5d4e3f2a1b0c
2026-01-04T10:00:03Z DATABASE_URL=postgres://app:hunter2@db.internal:5432/prod
2026-01-04T10:00:04Z Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c
2026-01-04T10:00:05Z request id=8f14e45f completed in 42ms
2026-01-04T10:00:06Z service ready on :8080
`;
