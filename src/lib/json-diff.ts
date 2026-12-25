/**
 * Deterministic key-sorted structural diff emitting RFC 6902 JSON Pointer ops.
 */

export interface DiffOp {
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: unknown;
  oldValue?: unknown;
}

function escapePointerToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val) && scalarText(val) === null;
}

/** Text of an object that stands for one value: a date, or an integer too large for a float. */
function scalarText(val: unknown): string | null {
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? String(val) : val.toISOString();
  const raw = (val as { rawJSON?: unknown } | null)?.rawJSON;
  return typeof raw === 'string' && Object.isFrozen(val) ? raw : null;
}

export function structuralDiff(a: unknown, b: unknown, basePath = ''): DiffOp[] {
  if (Object.is(a, b)) return [];
  const textA = scalarText(a);
  if (textA !== null && textA === scalarText(b)) return [];

  if (Array.isArray(a) && Array.isArray(b)) {
    const ops: DiffOp[] = [];
    const minLen = Math.min(a.length, b.length);
    for (let i = 0; i < minLen; i++) {
      ops.push(...structuralDiff(a[i], b[i], `${basePath}/${i}`));
    }
    for (let i = minLen; i < b.length; i++) {
      ops.push({ op: 'add', path: `${basePath}/${i}`, value: b[i] });
    }
    for (let i = a.length - 1; i >= minLen; i--) {
      ops.push({ op: 'remove', path: `${basePath}/${i}`, oldValue: a[i] });
    }
    return ops;
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const ops: DiffOp[] = [];
    const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort();
    for (const k of keys) {
      const childPath = `${basePath}/${escapePointerToken(k)}`;
      const inA = Object.prototype.hasOwnProperty.call(a, k);
      const inB = Object.prototype.hasOwnProperty.call(b, k);
      if (!inA && inB) {
        ops.push({ op: 'add', path: childPath, value: b[k] });
      } else if (inA && !inB) {
        ops.push({ op: 'remove', path: childPath, oldValue: a[k] });
      } else {
        ops.push(...structuralDiff(a[k], b[k], childPath));
      }
    }
    return ops;
  }

  return [{ op: 'replace', path: basePath || '/', value: b, oldValue: a }];
}
