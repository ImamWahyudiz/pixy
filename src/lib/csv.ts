/**
 * Zero-dependency RFC 4180 CSV parser & serializer.
 */

export function parseCsv(text: string, options: { delimiter?: string } = {}): string[][] {
  const delimiter = options.delimiter ?? ',';
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoteLine = 0;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    // A quote only opens a quoted field at its start, after optional spaces; elsewhere (5" pipe) it
    // is plain text.
    if (ch === '"' && /^ *$/.test(field)) {
      field = '';
      inQuotes = true;
      quoteLine = rows.length + 1;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error(`Quoted field in row ${quoteLine} is never closed.`);
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Finds the delimiter that splits the header into the most columns. One that also splits the next
 * rows into the same number of columns comes first. A comma wins a tie.
 */
export function detectCsvDelimiter(text: string): string {
  const lines: string[] = [];
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    lines.push(line.replace(/"(?:[^"]|"")*"/g, ''));
    if (lines.length === 6) break;
  }
  let best = ',';
  let bestScore = 0;
  for (const delimiter of [',', ';', '\t', '|']) {
    const [columns = 1, ...rest] = lines.map((line) => line.split(delimiter).length);
    if (columns === 1) continue;
    const score = columns + (rest.every((n) => n === columns) ? 1e6 : 0);
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Turns rows into objects keyed by the header row. A blank or missing header becomes col_N and a
 * repeated one gets a suffix (name_2), so no column is dropped.
 */
export function csvRowsToObjects(rows: string[][]): Record<string, string>[] {
  if (rows.length < 2) return [];
  const isBlank = (r: string[]) => r.length === 1 && r[0] === '';
  const body = rows[0].length > 1 ? rows.slice(1).filter((r) => !isBlank(r)) : rows.slice(1);
  const width = body.reduce((max, r) => Math.max(max, r.length), rows[0].length);
  const names = Array.from({ length: width }, (_, i) => rows[0][i]?.trim() || `col_${i + 1}`);
  const used = new Set(names);
  const seen = new Set<string>();
  const headers = names.map((name) => {
    let unique = name;
    for (let n = 2; seen.has(unique) || (unique !== name && used.has(unique)); n++) unique = `${name}_${n}`;
    seen.add(unique);
    return unique;
  });
  return body.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ''])));
}

export function stringifyCsv(
  rows: (string | number | boolean | null | undefined)[][],
  options: { delimiter?: string } = {}
): string {
  const delimiter = options.delimiter ?? ',';
  const escapeField = (val: string | number | boolean | null | undefined): string => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (str.includes(delimiter) || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return rows.map((r) => r.map(escapeField).join(delimiter)).join('\n') + (rows.length > 0 ? '\n' : '');
}
