export interface BibRecord {
  key: string;
  type: string;
  title: string;
  authors: string;
  year: string;
  venue: string;
  doi: string;
  url: string;
  abstract: string;
  keywords: string;
  sourceFile: string;
}

export type DedupeMode = 'doi' | 'doi-title' | 'none';

export interface DedupeResult {
  records: BibRecord[];
  totalInput: number;
  uniqueCount: number;
  duplicatesRemoved: number;
  duplicateDois: string[];
}

export function normalizeDoi(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim()
    .toLowerCase();
}

const LATEX_ACCENTS: Record<string, string> = {
  '`': '\u0300',
  "'": '\u0301',
  '^': '\u0302',
  '~': '\u0303',
  '=': '\u0304',
  u: '\u0306',
  '.': '\u0307',
  '"': '\u0308',
  r: '\u030A',
  H: '\u030B',
  v: '\u030C',
  d: '\u0323',
  c: '\u0327',
  k: '\u0328',
  b: '\u0331',
};
const LATEX_SYMBOLS: Record<string, string> = {
  ss: '\u00DF',
  ae: '\u00E6',
  AE: '\u00C6',
  oe: '\u0153',
  OE: '\u0152',
  aa: '\u00E5',
  AA: '\u00C5',
  o: '\u00F8',
  O: '\u00D8',
  l: '\u0142',
  L: '\u0141',
  dh: '\u00F0',
  DH: '\u00D0',
  th: '\u00FE',
  TH: '\u00DE',
  i: '\u0131',
  j: '\u0237',
  textendash: '\u2013',
  textemdash: '\u2014',
  textquoteright: '\u2019',
  textquoteleft: '\u2018',
  ldots: '\u2026',
  dots: '\u2026',
};

/** Turns LaTeX accents and symbols such as {\"o}, \'{e}, \v{c}, \ss and --- into Unicode text. */
function decodeLatex(raw: string): string {
  return (
    raw
      // \'e, \'{e}, \'{\i}, \"\i
      .replace(/\\([`'^~=."])\s*(?:\{\s*(?:\\([ij])|(\p{L}))\s*\}|\\([ij])(?![A-Za-z])|(\p{L}))/gu, (_m, mark, dotless, braced, bareDotless, bare) =>
        ((dotless ?? braced ?? bareDotless ?? bare) + LATEX_ACCENTS[mark]).normalize('NFC')
      )
      // \v{c}, \c c
      .replace(/\\([urHvdckb])(?:\s*\{\s*(?:\\([ij])|(\p{L}))\s*\}|\s+(\p{L}))/gu, (_m, mark, dotless, braced, bare) =>
        ((dotless ?? braced ?? bare) + LATEX_ACCENTS[mark]).normalize('NFC')
      )
      .replace(/\\([A-Za-z]+)(?:\{\}|\s+|(?![A-Za-z]))/g, (match, name) => LATEX_SYMBOLS[name] ?? match)
      // Formatting commands keep their argument
      .replace(/\\(?:emph|textit|textbf|textsc|textrm|texttt|textsuperscript|textsubscript|mathrm|url)\s*\{/g, '{')
      .replace(/\\([&%_$#{}])/g, (_m, ch) => (ch === '{' ? '\u0001' : ch === '}' ? '\u0002' : ch))
      .replace(/---/g, '\u2014')
      .replace(/(?<!-)--(?!-)/g, '\u2013')
      .replace(/(?<!\\)~/g, ' ')
  );
}

function cleanBibValue(raw: string, isLiteral = false): string {
  let s = raw.trim();
  if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('"') && s.endsWith('"'))) {
    s = s.slice(1, -1);
  }
  return (isLiteral ? s.replace(/\\([&%_$#~])/g, '$1') : decodeLatex(s))
    .replace(/[{}]/g, '')
    .replace(/\u0001/g, '{')
    .replace(/\u0002/g, '}')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitTopLevelCommas(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuotes = false;
  let start = 0;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '"' && depth === 0) {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes) {
      if (ch === '{') depth++;
      else if (ch === '}' && depth > 0) depth--;
      else if (ch === ',' && depth === 0) {
        parts.push(body.slice(start, i));
        start = i + 1;
      }
    }
  }
  if (start < body.length) parts.push(body.slice(start));
  return parts;
}

function extractBalancedValue(str: string, startIdx: number): { value: string; nextIdx: number } {
  let i = startIdx;
  while (i < str.length && /\s/.test(str[i])) i++;
  if (i >= str.length) return { value: '', nextIdx: i };

  if (str[i] === '{') {
    let depth = 0;
    const start = i;
    while (i < str.length) {
      if (str[i] === '\\') {
        i += 2;
        continue;
      }
      if (str[i] === '{') depth++;
      else if (str[i] === '}') {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      }
      i++;
    }
    return { value: str.slice(start, i), nextIdx: i };
  }

  if (str[i] === '"') {
    const start = i;
    i++;
    while (i < str.length) {
      if (str[i] === '\\') {
        i += 2;
        continue;
      }
      if (str[i] === '"') {
        i++;
        break;
      }
      i++;
    }
    return { value: str.slice(start, i), nextIdx: i };
  }

  const start = i;
  while (i < str.length && str[i] !== ',' && !/\s/.test(str[i])) i++;
  return { value: str.slice(start, i), nextIdx: i };
}

export function parseBibtex(text: string, sourceFile = ''): BibRecord[] {
  const records: BibRecord[] = [];
  const macros = new Map<string, string>();
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  let i = 0;
  while (i < clean.length) {
    const atIdx = clean.indexOf('@', i);
    if (atIdx === -1) break;

    const headerMatch = clean.slice(atIdx + 1).match(/^([a-zA-Z]+)\s*([{(])/);
    if (!headerMatch) {
      i = atIdx + 1;
      continue;
    }

    const entryType = headerMatch[1].toLowerCase();
    const openChar = headerMatch[2];
    const closeChar = openChar === '{' ? '}' : ')';
    const bodyStart = atIdx + 1 + headerMatch[0].length;

    let depth = 1;
    let j = bodyStart;
    let inQuotes = false;
    while (j < clean.length && depth > 0) {
      const ch = clean[j];
      if (ch === '\\') {
        j += 2;
        continue;
      }
      if (ch === '"' && depth === 1) {
        inQuotes = !inQuotes;
      } else if (!inQuotes) {
        if (ch === openChar) depth++;
        else if (ch === closeChar) depth--;
      }
      j++;
    }

    const body = clean.slice(bodyStart, j - 1);
    i = j;

    if (entryType === 'comment' || entryType === 'preamble') continue;

    if (entryType === 'string') {
      const eqIdx = body.indexOf('=');
      if (eqIdx !== -1) {
        const k = body.slice(0, eqIdx).trim().toLowerCase();
        const v = cleanBibValue(body.slice(eqIdx + 1));
        macros.set(k, v);
      }
      continue;
    }

    const parts = splitTopLevelCommas(body);
    const key = (parts[0] ?? '').trim();
    const fields = new Map<string, string>();

    for (const part of parts.slice(1)) {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) continue;
      const fieldName = part.slice(0, eqIdx).trim().toLowerCase();
      const rawField = part.slice(eqIdx + 1).trim();
      if (!rawField) continue;

      // A value is one or more parts joined with "#"; a bare word may be an @string macro
      const isLiteral = fieldName === 'url' || fieldName === 'doi';
      let joined = '';
      let next = 0;
      do {
        const { value, nextIdx } = extractBalancedValue(rawField, next);
        const isQuoted = /^[{"]/.test(value);
        const part = isQuoted ? value.slice(1, -1) : (macros.get(value.toLowerCase()) ?? value);
        joined += part;
        next = nextIdx + (/^\s*#/.exec(rawField.slice(nextIdx))?.[0].length ?? rawField.length);
      } while (next < rawField.length);
      fields.set(fieldName, cleanBibValue(`{${joined}}`, isLiteral));
    }

    records.push({
      key,
      type: entryType,
      title: fields.get('title') ?? '',
      authors: fields.get('author') ?? fields.get('editor') ?? '',
      year: fields.get('year') || (/\b\d{4}\b/.exec(fields.get('date') ?? '')?.[0] ?? ''),
      venue:
        fields.get('journal') ??
        fields.get('journaltitle') ??
        fields.get('booktitle') ??
        fields.get('publisher') ??
        fields.get('institution') ??
        fields.get('school') ??
        fields.get('organization') ??
        '',
      doi: normalizeDoi(fields.get('doi') ?? ''),
      url: fields.get('url') ?? '',
      abstract: fields.get('abstract') ?? '',
      keywords: fields.get('keywords') ?? '',
      sourceFile,
    });
  }

  return records;
}

export function parseRis(text: string, sourceFile = ''): BibRecord[] {
  const lines = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n/g, '\n').split('\n');
  const records: BibRecord[] = [];

  let current: {
    type: string;
    key: string;
    title: string;
    authors: string[];
    year: string;
    venue: string;
    doi: string;
    url: string;
    abstract: string;
    keywords: string[];
  } | null = null;
  let lastTag = '';

  const flush = () => {
    if (!current) return;
    records.push({
      key: current.key,
      type: current.type,
      title: current.title.trim(),
      authors: current.authors.join('; '),
      year: current.year,
      venue: current.venue.trim(),
      doi: normalizeDoi(current.doi),
      url: current.url.trim(),
      abstract: current.abstract.trim(),
      keywords: current.keywords.join('; '),
      sourceFile,
    });
    current = null;
    lastTag = '';
  };

  for (const line of lines) {
    const tagMatch = line.match(/^([A-Z][A-Z0-9])\s{1,2}-\s?(.*)$/);
    if (tagMatch) {
      const tag = tagMatch[1];
      const val = tagMatch[2].trim();
      lastTag = tag;

      if (tag === 'TY') {
        flush();
        current = {
          type: val.toLowerCase(),
          key: '',
          title: '',
          authors: [],
          year: '',
          venue: '',
          doi: '',
          url: '',
          abstract: '',
          keywords: [],
        };
        continue;
      }

      if (!current) continue;
      if (tag === 'ER') {
        flush();
        continue;
      }

      if (tag === 'ID' || tag === 'AN') {
        if (!current.key) current.key = val;
      } else if (tag === 'TI' || tag === 'T1') {
        current.title = val;
      } else if (tag === 'AU' || tag === 'A1') {
        if (val) current.authors.push(val);
      } else if (tag === 'PY' || tag === 'Y1') {
        const yMatch = val.match(/(\d{4})/);
        if (yMatch && !current.year) current.year = yMatch[1];
      } else if (tag === 'JO' || tag === 'JF' || tag === 'T2' || tag === 'BT') {
        if (!current.venue) current.venue = val;
      } else if (tag === 'DO' || tag === 'DI') {
        if (!current.doi) current.doi = val;
      } else if (tag === 'UR') {
        if (!current.url) current.url = val;
      } else if (tag === 'AB' || tag === 'N2') {
        current.abstract = current.abstract ? `${current.abstract} ${val}` : val;
      } else if (tag === 'KW') {
        if (val) current.keywords.push(val);
      }
    } else if (current && line.trim() && lastTag) {
      const cont = line.trim();
      if (lastTag === 'TI' || lastTag === 'T1') current.title += ` ${cont}`;
      else if (lastTag === 'AB' || lastTag === 'N2') current.abstract += ` ${cont}`;
    }
  }
  flush();
  return records;
}

export function dedupeBibRecords(records: BibRecord[], mode: DedupeMode): DedupeResult {
  if (mode === 'none') {
    return {
      records,
      totalInput: records.length,
      uniqueCount: records.length,
      duplicatesRemoved: 0,
      duplicateDois: [],
    };
  }

  const seenDois = new Set<string>();
  const byTitleYear = new Map<string, BibRecord>();
  const duplicateDois = new Set<string>();
  const unique: BibRecord[] = [];

  for (const rec of records) {
    if (rec.doi && seenDois.has(rec.doi)) {
      duplicateDois.add(rec.doi);
      continue;
    }

    const normTitle = rec.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const sig = mode === 'doi-title' && normTitle ? `${normTitle}::${rec.year.trim()}` : '';
    const match = sig ? byTitleYear.get(sig) : undefined;
    // Two different DOIs are two publications, such as a preprint and its journal version
    if (match && !(rec.doi && match.doi)) {
      if (rec.doi) seenDois.add(rec.doi);
      // Exports from different databases often miss different fields, so the kept record takes what it lacks
      for (const field of Object.keys(match) as (keyof BibRecord)[]) match[field] ||= rec[field];
      continue;
    }

    if (rec.doi) seenDois.add(rec.doi);
    const kept = { ...rec };
    if (sig && !match) byTitleYear.set(sig, kept);
    unique.push(kept);
  }

  return {
    records: unique,
    totalInput: records.length,
    uniqueCount: unique.length,
    duplicatesRemoved: records.length - unique.length,
    duplicateDois: Array.from(duplicateDois),
  };
}
