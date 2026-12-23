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

function cleanBibValue(raw: string): string {
  let s = raw.trim();
  if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('"') && s.endsWith('"'))) {
    s = s.slice(1, -1);
  }
  return s
    .replace(/\\&/g, '&')
    .replace(/\\%/g, '%')
    .replace(/\\_/g, '_')
    .replace(/[{}]/g, '')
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

      // Support simple # concatenation or macro lookup
      const { value } = extractBalancedValue(rawField, 0);
      const macroHit = macros.get(value.toLowerCase());
      fields.set(fieldName, cleanBibValue(macroHit ?? value));
    }

    records.push({
      key,
      type: entryType,
      title: fields.get('title') ?? '',
      authors: fields.get('author') ?? fields.get('editor') ?? '',
      year: fields.get('year') ?? '',
      venue:
        fields.get('journal') ??
        fields.get('booktitle') ??
        fields.get('publisher') ??
        fields.get('institution') ??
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
  const seenTitleYears = new Set<string>();
  const duplicateDois = new Set<string>();
  const unique: BibRecord[] = [];

  for (const rec of records) {
    if (rec.doi) {
      if (seenDois.has(rec.doi)) {
        duplicateDois.add(rec.doi);
        continue;
      }
      seenDois.add(rec.doi);
      unique.push(rec);
      continue;
    }

    if (mode === 'doi-title' && rec.title) {
      const normTitle = rec.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const sig = `${normTitle}::${rec.year.trim()}`;
      if (seenTitleYears.has(sig)) {
        continue;
      }
      seenTitleYears.add(sig);
    }

    unique.push(rec);
  }

  return {
    records: unique,
    totalInput: records.length,
    uniqueCount: unique.length,
    duplicatesRemoved: records.length - unique.length,
    duplicateDois: Array.from(duplicateDois),
  };
}
