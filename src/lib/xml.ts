import { SaxesParser } from 'saxes';
import { ExitCode, PixyError } from '../core/errors.js';

interface XmlFrame {
  name: string;
  attrs: Record<string, string>;
  children: Map<string, unknown[]>;
  text: string;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function coerceScalar(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (trimmed.includes('.') ? Number.isFinite(num) : Number.isSafeInteger(num)) {
      return num;
    }
  }
  return trimmed;
}

function finalizeFrame(frame: XmlFrame): unknown {
  const obj: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(frame.attrs)) {
    Object.defineProperty(obj, `@_${k}`, { value: v, enumerable: true, writable: true, configurable: true });
  }
  for (const [childName, values] of frame.children.entries()) {
    Object.defineProperty(obj, childName, {
      value: values.length === 1 ? values[0] : values,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  const hasAttrs = Object.keys(frame.attrs).length > 0;
  const hasChildren = frame.children.size > 0;
  const textTrimmed = frame.text.trim();

  if (!hasAttrs && !hasChildren) {
    return textTrimmed === '' ? '' : coerceScalar(frame.text);
  }
  if (textTrimmed !== '') {
    Object.defineProperty(obj, '#text', {
      value: coerceScalar(frame.text),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return obj;
}

export function parseXml(raw: string): Record<string, unknown> {
  const stack: XmlFrame[] = [];
  let rootName: string | null = null;
  let rootValue: unknown = null;

  const parser = new SaxesParser({ xmlns: false });
  parser.on('error', (err) => {
    throw new PixyError(`Failed to parse XML: ${err.message}`, {
      code: 'PARSE_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
      cause: err,
    });
  });
  parser.on('opentag', (node) => {
    if (FORBIDDEN_KEYS.has(node.name)) {
      throw new PixyError(`Forbidden XML element name: "${node.name}"`, {
        code: 'PARSE_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    for (const attrName of Object.keys(node.attributes)) {
      if (FORBIDDEN_KEYS.has(attrName)) {
        throw new PixyError(`Forbidden XML attribute name: "${attrName}"`, {
          code: 'PARSE_ERROR',
          exitCode: ExitCode.INPUT_ERROR,
        });
      }
    }
    stack.push({
      name: node.name,
      attrs: { ...node.attributes },
      children: new Map(),
      text: '',
    });
  });
  parser.on('text', (txt) => {
    if (stack.length > 0) {
      stack[stack.length - 1].text += txt;
    }
  });
  parser.on('cdata', (txt) => {
    if (stack.length > 0) {
      stack[stack.length - 1].text += txt;
    }
  });
  parser.on('closetag', () => {
    const frame = stack.pop();
    if (!frame) return;
    const val = finalizeFrame(frame);
    if (stack.length > 0) {
      const parent = stack[stack.length - 1];
      const list = parent.children.get(frame.name) ?? [];
      list.push(val);
      parent.children.set(frame.name, list);
    } else {
      rootName = frame.name;
      rootValue = val;
    }
  });

  try {
    parser.write(raw).close();
  } catch (err) {
    if (err instanceof PixyError) throw err;
    throw new PixyError(`Failed to parse XML: ${err instanceof Error ? err.message : String(err)}`, {
      code: 'PARSE_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
      cause: err,
    });
  }

  if (!rootName) {
    throw new PixyError('Failed to parse XML: empty document.', {
      code: 'PARSE_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  return { [rootName]: rootValue };
}

function escapeXmlText(val: string): string {
  return val.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeXmlAttr(val: string): string {
  return escapeXmlText(val).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function renderXmlNode(tag: string, value: unknown, indent: number, compact: boolean): string {
  const pad = compact ? '' : '  '.repeat(indent);
  const nl = compact ? '' : '\n';

  if (Array.isArray(value)) {
    return value.map((item) => renderXmlNode(tag, item, indent, compact)).join(nl);
  }

  if (value === null || value === undefined) {
    return `${pad}<${tag}/>`;
  }

  if (typeof value !== 'object') {
    const str = String(value);
    if (str === '') return `${pad}<${tag}/>`;
    return `${pad}<${tag}>${escapeXmlText(str)}</${tag}>`;
  }

  const record = value as Record<string, unknown>;
  const attrs: string[] = [];
  const children: [string, unknown][] = [];
  let textVal: unknown;

  for (const [k, v] of Object.entries(record)) {
    if (k.startsWith('@_')) {
      attrs.push(`${k.slice(2)}="${escapeXmlAttr(String(v ?? ''))}"`);
    } else if (k === '#text') {
      textVal = v;
    } else {
      children.push([k, v]);
    }
  }

  const attrStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
  if (children.length === 0 && (textVal === undefined || String(textVal) === '')) {
    return `${pad}<${tag}${attrStr}/>`;
  }

  if (children.length === 0) {
    return `${pad}<${tag}${attrStr}>${escapeXmlText(String(textVal))}</${tag}>`;
  }

  const innerLines: string[] = [];
  if (textVal !== undefined && String(textVal) !== '') {
    innerLines.push(`${compact ? '' : '  '.repeat(indent + 1)}${escapeXmlText(String(textVal))}`);
  }
  for (const [childKey, childVal] of children) {
    innerLines.push(renderXmlNode(childKey, childVal, indent + 1, compact));
  }

  return `${pad}<${tag}${attrStr}>${nl}${innerLines.join(nl)}${nl}${pad}</${tag}>`;
}

export function buildXml(data: unknown, opts: { compact?: boolean } = {}): string {
  const compact = Boolean(opts.compact);
  const wrapped = Array.isArray(data)
    ? { root: { item: data } }
    : typeof data === 'object' && data !== null && Object.keys(data).length === 1
      ? (data as Record<string, unknown>)
      : { root: data };
  const [rootTag, rootVal] = Object.entries(wrapped)[0];
  return renderXmlNode(rootTag, rootVal, 0, compact) + '\n';
}
