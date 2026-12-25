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

// Characters XML 1.0 forbids even when escaped
const ILLEGAL_CHARS = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;
const NAME_START = /^[A-Za-z_\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u3001-\uD7FF]/;
const NOT_NAME_CHAR = /[^A-Za-z0-9_.:\-\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u3001-\uD7FF]/g;

function escapeXmlText(val: string): string {
  return val.replace(ILLEGAL_CHARS, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeXmlAttr(val: string): string {
  return escapeXmlText(val)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\t\n\r]/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

interface RenderContext {
  compact: boolean;
  renamed: Map<string, string>;
}

/** "first name" and "2024" are valid JSON keys but not valid element names. */
function xmlName(key: string, ctx: RenderContext): string {
  let name = key.replace(NOT_NAME_CHAR, '_');
  if (!NAME_START.test(name)) name = `_${name}`;
  if (name !== key) ctx.renamed.set(key, name);
  return name;
}

/** Text of a value that is written as character data, or null for an array or object. */
function xmlScalar(value: unknown): string | null {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') return String(value);
  const raw = (value as { rawJSON?: unknown }).rawJSON;
  return typeof raw === 'string' && Object.isFrozen(value) ? raw : null;
}

function renderXmlNode(key: string, value: unknown, indent: number, ctx: RenderContext): string[] {
  const pad = ctx.compact ? '' : '  '.repeat(indent);
  const tag = xmlName(key, ctx);

  if (Array.isArray(value)) {
    // An array inside an array has no key of its own, so its values go into <item> elements
    return value.flatMap((item) => renderXmlNode(key, Array.isArray(item) ? { item } : item, indent, ctx));
  }

  const scalar = xmlScalar(value);
  if (scalar !== null) {
    return [scalar === '' ? `${pad}<${tag}/>` : `${pad}<${tag}>${escapeXmlText(scalar)}</${tag}>`];
  }

  let attrs = '';
  let text = '';
  const children: string[] = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const inline = xmlScalar(v);
    if (k.startsWith('@_') && k.length > 2 && inline !== null) {
      attrs += ` ${xmlName(k.slice(2), ctx)}="${escapeXmlAttr(inline)}"`;
    } else if (k === '#text' && inline !== null) {
      text = escapeXmlText(inline);
    } else {
      children.push(...renderXmlNode(k, v, indent + 1, ctx));
    }
  }

  if (children.length === 0) {
    return [text === '' ? `${pad}<${tag}${attrs}/>` : `${pad}<${tag}${attrs}>${text}</${tag}>`];
  }
  if (text !== '') children.unshift(`${ctx.compact ? '' : '  '.repeat(indent + 1)}${text}`);
  return [`${pad}<${tag}${attrs}>`, ...children, `${pad}</${tag}>`];
}

/** `onRename` receives the keys that had to change because they are not valid XML names. */
export function buildXml(
  data: unknown,
  opts: { compact?: boolean; onRename?: (renamed: Map<string, string>) => void } = {}
): string {
  const ctx: RenderContext = { compact: Boolean(opts.compact), renamed: new Map() };
  // XML needs exactly one root element
  const entries = xmlScalar(data) === null && !Array.isArray(data) ? Object.entries(data as object) : [];
  const hasRoot = entries.length === 1 && !Array.isArray(entries[0][1]) && !/^(?:@_|#text$)/.test(entries[0][0]);
  const [rootKey, rootValue] = hasRoot ? entries[0] : ['root', Array.isArray(data) ? { item: data } : data];
  const lines = renderXmlNode(rootKey, rootValue, 0, ctx);
  if (ctx.renamed.size > 0) opts.onRename?.(ctx.renamed);
  return lines.join(ctx.compact ? '' : '\n') + '\n';
}
