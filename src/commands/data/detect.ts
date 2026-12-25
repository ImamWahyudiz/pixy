import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { detectCsvDelimiter, parseCsv } from '../../lib/csv.js';

export type DataFormat = 'json' | 'yaml' | 'toml' | 'csv' | 'xml';

/**
 * Light module on purpose: no YAML/TOML/XML parser imports.
 * Query and the other data commands only need format detection, and pulling the
 * parsers in costs ~200 ms of process startup for a plain JSON file.
 */
export function detectDataFormat(filePath: string, raw: string, explicit?: string): DataFormat {
  if (explicit && explicit !== 'auto') {
    if (['json', 'yaml', 'toml', 'csv', 'xml'].includes(explicit)) {
      return explicit as DataFormat;
    }
    throw new PixyError(`Unsupported format "${explicit}".`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json' || ext === '.jsonc') return 'json';
  if (ext === '.yaml' || ext === '.yml') return 'yaml';
  if (ext === '.toml') return 'toml';
  if (ext === '.csv' || ext === '.tsv') return 'csv';
  if (ext === '.xml') return 'xml';

  const trimmed = raw.trimStart();
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (lines.length > 0) {
    const hasTomlHeader = lines.some((l) => /^\[[A-Za-z0-9_.-]+\]$/.test(l));
    const hasTomlAssign = lines.some((l) => /^[A-Za-z0-9_.-]+\s*=\s*.+$/.test(l));
    const hasYamlColon = lines.some((l) => /^[A-Za-z0-9_.-]+\s*:\s/.test(l) || /^[A-Za-z0-9_.-]+:$/.test(l));
    if (hasTomlHeader || (hasTomlAssign && !hasYamlColon)) {
      return 'toml';
    }
  }

  if (/^(?:[{[]|\/\/|\/\*)/.test(trimmed)) return 'json';
  if (trimmed.startsWith('<')) return 'xml';

  if (lines.length >= 2) {
    const hasYamlColon = lines.some((l) => /^[A-Za-z0-9_.-]+\s*:\s/.test(l) || /^[A-Za-z0-9_.-]+:$/.test(l));
    if (!hasYamlColon) {
      try {
        const rows = parseCsv(trimmed, { delimiter: detectCsvDelimiter(trimmed) });
        if (rows.length >= 2 && rows[0].length >= 2 && rows.slice(1, 5).every((r) => r.length === rows[0].length)) {
          return 'csv';
        }
      } catch {
        // not valid CSV
      }
    }
  }

  return 'yaml';
}
