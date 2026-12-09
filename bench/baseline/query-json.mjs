// Throwaway script an agent writes when no toolkit exists.
// Usage: node query-json.mjs <in.json> <out.json>
// Hard-coded to this one question; a new question means a new script.
import { readFile, writeFile } from 'node:fs/promises';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: query-json.mjs <in.json> <out.json>');
  process.exit(1);
}
const data = JSON.parse(await readFile(input, 'utf8'));
const names = data.users.filter((user) => user.active).map((user) => user.name);
await writeFile(output, JSON.stringify(names, null, 2) + '\n');
console.log(`wrote ${output}`);
