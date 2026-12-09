// Throwaway script an agent writes for a cross-domain deliverable: extract a
// DOCX, render a Mermaid chart and an SVG logo to PNG, then zip everything.
// Usage: node review-pack.mjs <notes.docx> <chart.mmd> <logo.svg> <outDir> <bundle.zip>
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { renderMermaidSVG } from 'beautiful-mermaid';

const [docxPath, chartPath, logoPath, outDir, zipPath] = process.argv.slice(2);
if (!docxPath || !outDir || !zipPath) {
  console.error('usage: review-pack.mjs <notes.docx> <chart.mmd> <logo.svg> <outDir> <bundle.zip>');
  process.exit(1);
}
await mkdir(outDir, { recursive: true });

const zip = unzipSync(new Uint8Array(await readFile(docxPath)));
const markdown = strFromU8(zip['word/document.xml'])
  .replace(/<\/w:p>/g, '\n')
  .replace(/<\/w:tr>/g, '\n')
  .replace(/<\/w:tc>/g, ' | ')
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&')
  .replace(/\n{2,}/g, '\n')
  .trim();
await writeFile(path.join(outDir, 'notes.md'), markdown + '\n');

const mermaidSvg = renderMermaidSVG(await readFile(chartPath, 'utf8'), { theme: 'github-light' });
await writeFile(path.join(outDir, 'chart.png'), await sharp(Buffer.from(mermaidSvg)).png().toBuffer());
await writeFile(path.join(outDir, 'logo.png'), await sharp(logoPath).resize({ width: 256 }).png().toBuffer());

const entries = {};
for (const name of await readdir(outDir)) entries[name] = new Uint8Array(await readFile(path.join(outDir, name)));
await writeFile(zipPath, zipSync(entries));
void strToU8;
console.log(`wrote ${zipPath}`);
