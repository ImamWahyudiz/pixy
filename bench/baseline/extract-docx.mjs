// Throwaway script an agent writes when no toolkit exists.
// Usage: node extract-docx.mjs <in.docx> <out.md>
// Strips OOXML tags by hand: loses headings, lists, tables and formatting.
import { readFile, writeFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: extract-docx.mjs <in.docx> <out.md>');
  process.exit(1);
}
const zip = unzipSync(new Uint8Array(await readFile(input)));
if (!zip['word/document.xml']) throw new Error('missing word/document.xml');
const text = strFromU8(zip['word/document.xml'])
  .replace(/<w:tab[^>]*\/>/g, '\t')
  .replace(/<\/w:p>/g, '\n')
  .replace(/<\/w:tr>/g, '\n')
  .replace(/<\/w:tc>/g, ' | ')
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/\n{2,}/g, '\n')
  .trim();
await writeFile(output, text + '\n');
console.log(`wrote ${output}`);
