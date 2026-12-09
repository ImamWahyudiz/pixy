// Throwaway script an agent writes when no toolkit exists.
// Usage: node convert-yaml.mjs <in.yaml> <out.json>
import { readFile, writeFile } from 'node:fs/promises';
import YAML from 'yaml';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: convert-yaml.mjs <in.yaml> <out.json>');
  process.exit(1);
}
await writeFile(output, JSON.stringify(YAML.parse(await readFile(input, 'utf8')), null, 2) + '\n');
console.log(`wrote ${output}`);
