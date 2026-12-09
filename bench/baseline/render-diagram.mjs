// Throwaway script an agent writes when no toolkit exists.
// Usage: node render-diagram.mjs <in.mmd> <out.svg>
import { readFile, writeFile } from 'node:fs/promises';
import { renderMermaidSVG } from 'beautiful-mermaid';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: render-diagram.mjs <in.mmd> <out.svg>');
  process.exit(1);
}
const source = await readFile(input, 'utf8');
await writeFile(output, renderMermaidSVG(source, { theme: 'github-light' }));
console.log(`wrote ${output}`);
