import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import YAML from 'yaml';
import { ExitCode, PixyError } from '../core/errors.js';
import { csvRowsToObjects, detectCsvDelimiter, parseCsv, stringifyCsv } from './csv.js';
import type { DataFormat } from './data-format.js';
import { exactInteger, isRawNumber, parseJsonText } from './lossless-json.js';
import { buildXml, parseXml } from './xml.js';

export interface ParseOptions {
  /** CSV delimiter; detected from the header row when omitted. */
  delimiter?: string;
  /** Keep integers that a float cannot hold (large IDs) as raw numbers instead of rounding them. */
  exactIntegers?: boolean;
}

export function parseStructuredData(raw: string, format: DataFormat, opts: ParseOptions = {}): unknown {
  const exact = Boolean(opts.exactIntegers);
  try {
    if (format === 'json') return parseJsonText(raw, exact ? 'exact-integers' : 'plain').value;
    if (format === 'yaml') return exact ? mapBigInts(YAML.parse(raw, { intAsBigInt: true })) : YAML.parse(raw);
    if (format === 'toml') return exact ? mapBigInts(parseToml(raw, { integersAsBigInt: 'asNeeded' })) : parseToml(raw);
    if (format === 'csv') {
      return csvRowsToObjects(parseCsv(raw, { delimiter: opts.delimiter ?? detectCsvDelimiter(raw) }));
    }
    if (format === 'xml') {
      return parseXml(raw);
    }
  } catch (err) {
    throw new PixyError(
      `Failed to parse ${format.toUpperCase()}: ${err instanceof Error ? err.message : String(err)}`,
      { code: 'PARSE_ERROR', exitCode: ExitCode.INPUT_ERROR, cause: err }
    );
  }
  throw new PixyError(`Unsupported input format: ${format}`, {
    code: 'INVALID_OPTION',
    exitCode: ExitCode.INPUT_ERROR,
  });
}

const isBranch = (value: unknown): value is Record<string, unknown> | unknown[] =>
  typeof value === 'object' && value !== null && !(value instanceof Date) && !isRawNumber(value);

export function mapValues(value: unknown, fn: (leaf: unknown) => unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => mapValues(item, fn));
  if (isBranch(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapValues(v, fn)]));
  return fn(value);
}

/** Turns the BigInts of the YAML and TOML parsers into numbers, or raw numbers when too large. */
export const mapBigInts = (value: unknown): unknown =>
  mapValues(value, (leaf) => (typeof leaf === 'bigint' ? exactInteger(String(leaf)) : leaf));

export const toTomlValue = (value: unknown): unknown =>
  mapValues(value, (leaf) => {
    if (!isRawNumber(leaf)) return leaf;
    if (!/^-?\d+$/.test(leaf.rawJSON)) return Number(leaf.rawJSON);
    const int = BigInt(leaf.rawJSON);
    if (BigInt.asIntN(64, int) !== int) {
      throw new PixyError(`TOML integers are limited to 64 bits: ${leaf.rawJSON}`, {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
        hint: 'Store the value as text instead (data set: --string).',
      });
    }
    return int;
  });

export function createYamlNode(doc: YAML.Document, value: unknown): YAML.Node {
  const toNode = (_key: unknown, val: unknown): unknown => {
    if (!isRawNumber(val)) return val;
    const node = new YAML.Scalar(Number(val.rawJSON));
    node.source = val.rawJSON;
    return node;
  };
  return doc.createNode(toNode('', value), toNode);
}

// By default the yaml package re-renders every number in the document from its float value.
// Writing the source text back keeps large IDs, 1.10, and 0x1F intact.
export function keepNumberSource(tags: YAML.Tags): YAML.Tags {
  return tags.map((tag) =>
    typeof tag === 'object' && !tag.collection && /:(?:int|float)$/.test(tag.tag)
      ? {
          ...tag,
          stringify: (item, ...rest) => item.source ?? tag.stringify?.(item, ...rest) ?? String(item.value),
        }
      : tag
  );
}

export function serializeData(
  data: unknown,
  format: DataFormat,
  opts: { delimiter?: string; compact?: boolean; warn: (msg: string) => void }
): string {
  if (format === 'json') {
    return (opts.compact ? JSON.stringify(data) : JSON.stringify(data, null, 2)) + '\n';
  }
  if (format === 'yaml') {
    const doc = new YAML.Document(null, { customTags: keepNumberSource });
    doc.contents = createYamlNode(doc, data);
    return doc.toString();
  }
  if (format === 'toml') {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw new PixyError('TOML root must be a key-value table/object.', {
        code: 'TOML_ROOT_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const toml = toTomlValue(data) as Record<string, unknown>;
    try {
      return stringifyToml(toml) + '\n';
    } catch (err) {
      throw new PixyError(`Cannot write this data as TOML: ${err instanceof Error ? err.message : String(err)}`, {
        code: 'TOML_VALUE_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
        cause: err,
      });
    }
  }
  if (format === 'csv') {
    if (!Array.isArray(data)) {
      throw new PixyError('CSV output requires an array of objects or array of rows.', {
        code: 'CSV_ROOT_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    if (data.length === 0) return '';
    const cell = (value: unknown): string => {
      if (value === null || value === undefined) return '';
      if (value instanceof Date) return value.toISOString();
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
    };
    if (data.every(Array.isArray)) {
      return stringifyCsv(data.map((row) => row.map(cell)), { delimiter: opts.delimiter });
    }
    // Rows that are not objects have no column names, so they share one called "value"
    const records = data.map((row) => (isBranch(row) && !Array.isArray(row) ? row : { value: row }));
    const headers = Array.from(new Set(records.flatMap((row) => Object.keys(row))));
    return stringifyCsv(
      [headers, ...records.map((row) => headers.map((h) => cell((row as Record<string, unknown>)[h])))],
      { delimiter: opts.delimiter }
    );
  }
  if (format === 'xml') {
    return buildXml(data, {
      compact: opts.compact,
      onRename: (renamed) => {
        const sample = Array.from(renamed, ([key, name]) => `"${key}" -> <${name}>`).slice(0, 5).join(', ');
        opts.warn(`${renamed.size} key(s) are not valid XML names and were renamed: ${sample}`);
      },
    });
  }
  return '';
}

/** Accepts one character, or "\\t" and "tab" because a real tab is hard to type in a shell. */
export function parseDelimiter(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined;
  const delimiter = /^(?:\\t|tab)$/i.test(raw) ? '\t' : raw;
  if (delimiter.length !== 1 || /["\r\n]/.test(delimiter)) {
    throw new PixyError(`Invalid --delimiter "${raw}". Use one character, or "tab".`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  return delimiter;
}
