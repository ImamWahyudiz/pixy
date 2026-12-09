// Throwaway script an agent writes when no toolkit exists.
// Usage: node redact-log.mjs <in.log> <out.log>
// Regex-only: misses high-entropy secrets and unknown key names.
import { readFile, writeFile } from 'node:fs/promises';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: redact-log.mjs <in.log> <out.log>');
  process.exit(1);
}
const redacted = (await readFile(input, 'utf8'))
  .replace(/AKIA[0-9A-Z]{16}/g, '[REDACTED]')
  .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
  .replace(/(password|passwd|pwd)=([^\s&]+)/gi, '$1=[REDACTED]')
  .replace(/(:\/\/[^:\s]+:)([^@\s]+)(@)/g, '$1[REDACTED]$3')
  .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]');
await writeFile(output, redacted);
console.log(`wrote ${output}`);
