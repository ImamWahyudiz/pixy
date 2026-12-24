import path from 'node:path';
import { patch as patchToml } from '@decimalturn/toml-patch';
import { parse as parseToml } from 'smol-toml';
import YAML from 'yaml';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath, readInputText, writeOutputText } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { isRawNumber, parseJsonLossless, rawNumber } from '../../lib/lossless-json.js';
import { detectDataFormat } from './convert.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function parsePathSegments(rawPath: string): string[] {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new PixyError('Path cannot be empty.', { code: 'INVALID_PATH', exitCode: ExitCode.INPUT_ERROR });
  }
  const segs = trimmed.startsWith('/')
    ? trimmed.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'))
    : trimmed.split('.');
  for (const seg of segs) {
    if (FORBIDDEN_KEYS.has(seg)) {
      throw new PixyError(`Forbidden key segment: "${seg}"`, {
        code: 'INVALID_PATH',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
  }
  return segs;
}

function resolveYamlSegments(doc: YAML.Document, rawSegments: string[]): (string | number)[] {
  const resolved: (string | number)[] = [];
  let node: unknown = doc.contents;
  for (const seg of rawSegments) {
    if (YAML.isSeq(node) && /^\d+$/.test(seg)) {
      const idx = Number(seg);
      resolved.push(idx);
      node = node.get(idx, true);
    } else {
      resolved.push(seg);
      if (YAML.isMap(node)) {
        node = node.get(seg, true);
      } else {
        node = undefined;
      }
    }
  }
  return resolved;
}

function getAtPath(obj: unknown, segments: string[]): unknown {
  let cur: unknown = obj;
  for (const seg of segments) {
    if (!isContainer(cur)) return undefined;
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(seg)) return undefined;
      cur = cur[Number(seg)];
    } else {
      cur = cur[seg];
    }
  }
  return cur;
}

function isContainer(val: unknown): val is Record<string, unknown> | unknown[] {
  return typeof val === 'object' && val !== null && !isRawNumber(val);
}

function setAtPath(obj: unknown, segments: string[], value: unknown): void {
  if (!isContainer(obj)) {
    throw new PixyError('Root document must be an object or array.', {
      code: 'INVALID_DOCUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  let cur = obj;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(seg)) {
        throw new PixyError(`Invalid array index "${seg}".`, {
          code: 'INVALID_PATH',
          exitCode: ExitCode.INPUT_ERROR,
        });
      }
      const idx = Number(seg);
      if (!isContainer(cur[idx])) {
        cur[idx] = {};
      }
      cur = cur[idx] as Record<string, unknown> | unknown[];
    } else {
      if (!isContainer(cur[seg])) {
        cur[seg] = {};
      }
      cur = cur[seg] as Record<string, unknown> | unknown[];
    }
  }
  const last = segments[segments.length - 1];
  if (Array.isArray(cur)) {
    if (!/^\d+$/.test(last)) {
      throw new PixyError(`Invalid array index "${last}".`, {
        code: 'INVALID_PATH',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    cur[Number(last)] = value;
  } else {
    cur[last] = value;
  }
}

function deleteAtPath(obj: unknown, segments: string[]): boolean {
  if (!isContainer(obj)) return false;
  let cur = obj;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const next = Array.isArray(cur)
      ? /^\d+$/.test(seg)
        ? cur[Number(seg)]
        : undefined
      : cur[seg];
    if (!isContainer(next)) return false;
    cur = next;
  }
  const last = segments[segments.length - 1];
  if (Array.isArray(cur)) {
    if (!/^\d+$/.test(last)) return false;
    const idx = Number(last);
    if (idx < 0 || idx >= cur.length) return false;
    cur.splice(idx, 1);
    return true;
  }
  if (Object.prototype.hasOwnProperty.call(cur, last)) {
    delete cur[last];
    return true;
  }
  return false;
}

function detectJsonIndent(raw: string): string | number {
  const m = raw.match(/\n([ \t]+)"/);
  if (!m) return 2;
  return m[1].startsWith('\t') ? '\t' : m[1].length;
}

function parseValueArg(rawVal: string, forceString: boolean): unknown {
  if (forceString) return rawVal;
  const t = rawVal.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null') return null;
  // Same grammar as a JSON number: 00123 is a zip code or an ID, not the number 123.
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(t)) return rawNumber(t);
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']')) || (t.startsWith('"') && t.endsWith('"'))) {
    try {
      return parseJsonLossless(t);
    } catch {
      return rawVal;
    }
  }
  return rawVal;
}

async function writeEdited(
  rawInput: string,
  domainAction: 'set' | 'delete',
  updatedText: string,
  args: Record<string, unknown>,
  noClobber: boolean
): Promise<string | null> {
  if (args.inPlace) {
    if (rawInput === '-') {
      throw new PixyError('Cannot use --in-place with stdin (-).', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    return writeOutputText(path.resolve(cleanPath(rawInput)), updatedText, false);
  }
  if (typeof args.output === 'string') {
    const outPath = await resolveFileOutput({
      inputPath: rawInput,
      domain: 'data',
      action: domainAction,
      defaultFilename: rawInput === '-' ? 'edited.txt' : path.basename(rawInput),
      explicitOutput: args.output,
      noClobber,
    });
    return writeOutputText(outPath, updatedText, noClobber);
  }
  return null;
}

// By default the yaml package re-renders every number in the document from its float value.
// Writing the source text back keeps large IDs, 1.10, and 0x1F intact.
function keepNumberSource(tags: YAML.Tags): YAML.Tags {
  return tags.map((tag) =>
    typeof tag === 'object' && !tag.collection && /:(?:int|float)$/.test(tag.tag)
      ? {
          ...tag,
          stringify: (item, ...rest) => item.source ?? tag.stringify?.(item, ...rest) ?? String(item.value),
        }
      : tag
  );
}

function createYamlNode(doc: YAML.Document, value: unknown): YAML.Node {
  const toNode = (_key: unknown, val: unknown): unknown => {
    if (!isRawNumber(val)) return val;
    const node = new YAML.Scalar(Number(val.rawJSON));
    node.source = val.rawJSON;
    return node;
  };
  return doc.createNode(toNode('', value), toNode);
}

function setYamlValue(doc: YAML.Document, segments: (string | number)[], value: unknown): void {
  const existing = doc.getIn(segments, true);
  const node = createYamlNode(doc, value);
  if (YAML.isScalar(existing) && YAML.isScalar(node)) {
    // Reuse the node so its comments and quoting style stay; drop the old number's formatting.
    existing.value = node.value;
    existing.source = node.source;
    existing.format = undefined;
    existing.minFractionDigits = undefined;
    return;
  }
  doc.setIn(segments, node);
  if (YAML.isNode(existing)) {
    node.commentBefore ??= existing.commentBefore;
    node.comment ??= existing.comment;
  }
}

function toTomlValue(value: unknown): unknown {
  if (isRawNumber(value)) {
    if (!/^-?\d+$/.test(value.rawJSON)) return Number(value.rawJSON);
    const int = BigInt(value.rawJSON);
    if (BigInt.asIntN(64, int) !== int) {
      throw new PixyError(`TOML integers are limited to 64 bits: ${value.rawJSON}`, {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
        hint: 'Pass --string to store the value as text.',
      });
    }
    return int;
  }
  if (Array.isArray(value)) return value.map(toTomlValue);
  if (isContainer(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toTomlValue(v)]));
  return value;
}

function fromTomlValue(value: unknown): unknown {
  if (typeof value === 'bigint') return rawNumber(String(value));
  if (Array.isArray(value)) return value.map(fromTomlValue);
  if (isContainer(value) && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fromTomlValue(v)]));
  }
  return value;
}

function parseYamlForEdit(rawText: string): YAML.Document {
  const doc = YAML.parseDocument(rawText, { customTags: keepNumberSource });
  if (doc.errors.length > 0) {
    throw new PixyError(`Failed to parse YAML: ${doc.errors[0].message}`, {
      code: 'PARSE_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
      cause: doc.errors[0],
    });
  }
  return doc;
}

function parseJsonForEdit(rawText: string): unknown {
  try {
    return parseJsonLossless(rawText);
  } catch (err) {
    throw new PixyError(`Failed to parse JSON: ${err instanceof Error ? err.message : String(err)}`, {
      code: 'PARSE_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
      cause: err,
    });
  }
}

function parseTomlForEdit(rawText: string): Record<string, unknown> {
  try {
    return parseToml(rawText, { integersAsBigInt: 'asNeeded' }) as Record<string, unknown>;
  } catch (err) {
    throw new PixyError(`Failed to parse TOML: ${err instanceof Error ? err.message : String(err)}`, {
      code: 'PARSE_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
      cause: err,
    });
  }
}

export const getHandler: ToolHandler = async (args) => {
  const rawInput = String(args.inputPath ?? '').trim();
  const keyPath = String(args.keyPath ?? '').trim();
  if (!rawInput || !keyPath) {
    throw new PixyError('Missing required arguments: inputPath and keyPath.', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const rawText = await readInputText(rawInput);
  const format = detectDataFormat(rawInput, rawText, typeof args.from === 'string' ? args.from : 'auto');
  const segments = parsePathSegments(keyPath);

  let value: unknown;
  if (format === 'yaml') {
    const doc = parseYamlForEdit(rawText);
    const yamlSegs = resolveYamlSegments(doc, segments);
    const node = doc.getIn(yamlSegs, true);
    value = node && typeof (node as { toJSON?: () => unknown }).toJSON === 'function'
      ? (node as { toJSON: () => unknown }).toJSON()
      : node;
  } else if (format === 'toml') {
    value = fromTomlValue(getAtPath(parseTomlForEdit(rawText), segments));
  } else if (format === 'json') {
    value = getAtPath(parseJsonForEdit(rawText), segments);
  } else {
    throw new PixyError(`data.get supports json, yaml, and toml (got ${format}).`, {
      code: 'UNSUPPORTED_FORMAT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  if (value === undefined) {
    throw new PixyError(`Path not found: ${keyPath}`, {
      code: 'PATH_NOT_FOUND',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  return {
    data: { path: keyPath, format, value },
    text: typeof value === 'string' ? value : JSON.stringify(value, null, 2),
  };
};

export const setHandler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  const keyPath = String(args.keyPath ?? '').trim();
  if (!rawInput || !keyPath || args.value === undefined) {
    throw new PixyError('Missing required arguments: inputPath, keyPath, and value.', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const rawText = await readInputText(rawInput);
  const format = detectDataFormat(rawInput, rawText, typeof args.from === 'string' ? args.from : 'auto');
  const segments = parsePathSegments(keyPath);
  const newVal = parseValueArg(String(args.value), Boolean(args.string));

  let updatedText = '';
  if (format === 'yaml') {
    const doc = parseYamlForEdit(rawText);
    const yamlSegs = resolveYamlSegments(doc, segments);
    setYamlValue(doc, yamlSegs, newVal);
    updatedText = doc.toString();
  } else if (format === 'toml') {
    if (newVal === null) {
      throw new PixyError(
        'TOML does not support null values. Use data.delete to remove a key, or pass --string "null".',
        {
          code: 'INVALID_OPTION',
          exitCode: ExitCode.INPUT_ERROR,
        }
      );
    }
    const obj = parseTomlForEdit(rawText);
    setAtPath(obj, segments, toTomlValue(newVal));
    updatedText = patchToml(rawText, obj);
  } else if (format === 'json') {
    const obj = parseJsonForEdit(rawText);
    setAtPath(obj, segments, newVal);
    updatedText = JSON.stringify(obj, null, detectJsonIndent(rawText)) + '\n';
  } else {
    throw new PixyError(`data.set supports json, yaml, and toml (got ${format}).`, {
      code: 'UNSUPPORTED_FORMAT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const savedPath = await writeEdited(rawInput, 'set', updatedText, args, ctx.noClobber);
  const wroteStdout = !savedPath && typeof args.output === 'string' && cleanPath(args.output).trim() === '-';
  return {
    data: {
      path: keyPath,
      value: newVal,
      format,
      output: savedPath ?? (wroteStdout ? 'stdout' : null),
      content: savedPath || wroteStdout ? undefined : updatedText,
    },
    text: wroteStdout ? '' : savedPath ? `Updated ${keyPath} in ${savedPath}` : updatedText,
  };
};

export const deleteHandler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  const keyPath = String(args.keyPath ?? '').trim();
  if (!rawInput || !keyPath) {
    throw new PixyError('Missing required arguments: inputPath and keyPath.', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const rawText = await readInputText(rawInput);
  const format = detectDataFormat(rawInput, rawText, typeof args.from === 'string' ? args.from : 'auto');
  const segments = parsePathSegments(keyPath);

  let updatedText = '';
  let deleted = false;

  if (format === 'yaml') {
    const doc = parseYamlForEdit(rawText);
    deleted = doc.deleteIn(resolveYamlSegments(doc, segments));
    updatedText = doc.toString();
  } else if (format === 'toml') {
    const obj = parseTomlForEdit(rawText);
    deleted = deleteAtPath(obj, segments);
    updatedText = deleted ? patchToml(rawText, obj) : rawText;
  } else if (format === 'json') {
    const obj = parseJsonForEdit(rawText);
    deleted = deleteAtPath(obj, segments);
    updatedText = JSON.stringify(obj, null, detectJsonIndent(rawText)) + '\n';
  } else {
    throw new PixyError(`data.delete supports json, yaml, and toml (got ${format}).`, {
      code: 'UNSUPPORTED_FORMAT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  if (!deleted) {
    throw new PixyError(`Path not found: ${keyPath}`, {
      code: 'PATH_NOT_FOUND',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const savedPath = await writeEdited(rawInput, 'delete', updatedText, args, ctx.noClobber);
  const wroteStdout = !savedPath && typeof args.output === 'string' && cleanPath(args.output).trim() === '-';
  return {
    data: {
      path: keyPath,
      deleted: true,
      format,
      output: savedPath ?? (wroteStdout ? 'stdout' : null),
      content: savedPath || wroteStdout ? undefined : updatedText,
    },
    text: wroteStdout ? '' : savedPath ? `Deleted ${keyPath} in ${savedPath}` : updatedText,
  };
};
