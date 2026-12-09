// Throwaway script an agent writes when no toolkit exists.
// Usage: node extract-pdf.mjs <in.pdf> <out.txt>
import { readFile, writeFile } from 'node:fs/promises';
import { getDocumentProxy, extractText } from 'unpdf';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: extract-pdf.mjs <in.pdf> <out.txt>');
  process.exit(1);
}
const pdf = await getDocumentProxy(new Uint8Array(await readFile(input)));
const { text } = await extractText(pdf, { mergePages: true });
await writeFile(output, text);
console.log(`wrote ${output}`);
