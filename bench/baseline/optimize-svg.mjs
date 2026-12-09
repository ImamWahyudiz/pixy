// Throwaway script an agent writes when no toolkit exists.
// Usage: node optimize-svg.mjs <in> <out>
import { readFile, writeFile } from 'node:fs/promises';
import { optimize } from 'svgo';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: optimize-svg.mjs <in> <out>');
  process.exit(1);
}
const source = await readFile(input, 'utf8');
const result = optimize(source, { path: input, multipass: true, floatPrecision: 2 });
if ('error' in result) throw new Error(result.error);
await writeFile(output, result.data);
console.log(`wrote ${output}`);
