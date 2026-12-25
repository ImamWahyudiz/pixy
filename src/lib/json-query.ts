import { find, query } from 'padvinder';
import { exactInteger, isRawNumber } from './lossless-json.js';

/** End of the last `[?...]` segment, or 0. Brackets and question marks inside strings do not count. */
function endOfLastFilter(expr: string): number {
  let depth = 0;
  let quote = '';
  let hasFilter = false;
  let end = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '[' || ch === '(') {
      if (depth++ === 0) hasFilter = false;
    } else if (ch === ']' || ch === ')') {
      if (--depth === 0 && hasFilter) end = i + 1;
    } else if (ch === '?' && depth === 1) {
      hasFilter = true;
    }
  }
  return end;
}

/**
 * Runs a JSONPath query on data that may hold raw numbers (see lossless-json.ts). Filters compare
 * plain numbers, as everywhere else, but the results keep every digit of a large integer.
 */
export function queryJson(expr: string, data: unknown): unknown[] {
  // BigInt is a value the query engine passes along untouched, unlike the raw number object
  const exactOf = new Map<unknown, unknown>();
  let hasRaw = false;
  const build = (value: unknown): { plain: unknown; exact: unknown } => {
    if (isRawNumber(value)) {
      hasRaw = true;
      const pair = { plain: Number(value.rawJSON), exact: BigInt(value.rawJSON) };
      if (!exactOf.has(pair.plain)) exactOf.set(pair.plain, pair.exact);
      return pair;
    }
    if (typeof value !== 'object' || value === null || value instanceof Date) return { plain: value, exact: value };
    let pair: { plain: unknown; exact: unknown };
    if (Array.isArray(value)) {
      const items = value.map(build);
      pair = { plain: items.map((p) => p.plain), exact: items.map((p) => p.exact) };
    } else {
      const entries = Object.entries(value).map(([k, v]) => [k, build(v)] as const);
      pair = {
        plain: Object.fromEntries(entries.map(([k, p]) => [k, p.plain])),
        exact: Object.fromEntries(entries.map(([k, p]) => [k, p.exact])),
      };
    }
    exactOf.set(pair.plain, pair.exact);
    return pair;
  };
  const { plain, exact } = build(data);
  if (!hasRaw) return find(expr, data);

  query(expr); // Reports a syntax error in terms of the whole expression
  const split = endOfLastFilter(expr);
  const rest = expr.slice(split || expr.indexOf('$') + 1).trim();
  const starts = split === 0 ? [exact] : find(expr.slice(0, split), plain).map((node) => exactOf.get(node) ?? node);
  const matches = rest === '' ? starts : starts.flatMap((node) => find(`$${rest}`, node));

  const toRaw = (value: unknown): unknown => {
    if (typeof value === 'bigint') return exactInteger(String(value));
    if (Array.isArray(value)) return value.map(toRaw);
    if (typeof value !== 'object' || value === null || value instanceof Date) return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toRaw(v)]));
  };
  return matches.map(toRaw);
}
