// Throwaway script an agent writes for a data migration: convert, mutate,
// query, and produce an RFC 6902 patch by hand.
// Usage: node data-migrate.mjs <config.yaml> <users.json> <outDir>
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';

const [configPath, usersPath, outDir] = process.argv.slice(2);
if (!configPath || !usersPath || !outDir) {
  console.error('usage: data-migrate.mjs <config.yaml> <users.json> <outDir>');
  process.exit(1);
}
await mkdir(outDir, { recursive: true });

const config = YAML.parse(await readFile(configPath, 'utf8'));
await writeFile(path.join(outDir, 'config.json'), JSON.stringify(config, null, 2) + '\n');

const next = structuredClone(config);
next.service.port = 9090;
await writeFile(path.join(outDir, 'config.next.json'), JSON.stringify(next, null, 2) + '\n');

function diff(before, after, pointer = '') {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isObject(before) || !isObject(after)) {
    return [{ op: 'replace', path: pointer || '/', value: after }];
  }
  const ops = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const at = `${pointer}/${key}`;
    if (!(key in before)) ops.push({ op: 'add', path: at, value: after[key] });
    else if (!(key in after)) ops.push({ op: 'remove', path: at });
    else ops.push(...diff(before[key], after[key], at));
  }
  return ops;
}
await writeFile(path.join(outDir, 'patch.json'), JSON.stringify(diff(config, next), null, 2) + '\n');

const users = JSON.parse(await readFile(usersPath, 'utf8'));
const names = users.users.filter((user) => user.active).map((user) => user.name);
await writeFile(path.join(outDir, 'active-names.json'), JSON.stringify(names, null, 2) + '\n');
console.log(`wrote ${outDir}`);
