export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'bold'; children: InlineNode[] }
  | { type: 'italic'; children: InlineNode[] }
  | { type: 'code'; text: string }
  | { type: 'strike'; children: InlineNode[] }
  | { type: 'link'; label: string; url: string };

export interface ListItem {
  /** Text shown before the item: a bullet, or the number written in the source. */
  marker: string;
  /** Nesting depth, 0 for the outermost list. */
  level: number;
  inlines: InlineNode[];
}

export type BlockNode =
  | { type: 'heading'; level: number; inlines: InlineNode[] }
  | { type: 'paragraph'; inlines: InlineNode[] }
  | { type: 'list'; items: ListItem[] }
  | { type: 'blockquote'; inlines: InlineNode[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'table'; headers: InlineNode[][]; rows: InlineNode[][][] }
  | { type: 'hr' };

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: '\u00A0' };

/** End of a code span opened by the backtick run at `i`, or -1. The closing run has the same length. */
function codeSpan(text: string, i: number): { content: string; end: number } | null {
  const fence = /^`+/.exec(text.slice(i))![0];
  let from = i + fence.length;
  while ((from = text.indexOf(fence, from)) !== -1) {
    let runEnd = from;
    while (text[runEnd] === '`') runEnd++;
    if (runEnd - from === fence.length) {
      const content = text.slice(i + fence.length, from);
      const padded = /^ .* $/s.test(content) && content.trim() !== '';
      return { content: padded ? content.slice(1, -1) : content, end: runEnd };
    }
    from = runEnd;
  }
  return null;
}

/**
 * Finds the closing `*`, `_`, `**`, `__` or `~~` for an opener at `i`, or -1 when the marker is plain
 * text. An underscore inside a word (user_id) never opens or closes emphasis, and neither does a
 * marker next to a space (2 * 3). `unclosed` remembers markers with no closer in the rest of the
 * text, so that a long line full of them is searched once.
 */
function findEmphasisEnd(text: string, i: number, size: 1 | 2, unclosed: Set<string>): number {
  const ch = text[i];
  let next = i;
  while (text[next] === ch) next++;
  if (/\s/.test(text[next] ?? ' ')) return -1;
  if (ch === '_' && WORD_CHAR.test(text[i - 1] ?? ' ')) return -1;
  const marker = ch.repeat(size);
  if (unclosed.has(marker)) return -1;
  let j = i + size;
  while (j < text.length) {
    if (text[j] === '\\') {
      j += 2;
    } else if (text[j] === '`') {
      const span = codeSpan(text, j);
      j = span ? span.end : j + /^`+/.exec(text.slice(j))![0].length;
    } else if (text[j] === ch) {
      const start = j;
      while (text[j] === ch) j++;
      const run = j - start;
      const closes =
        start > i + size &&
        !/\s/.test(text[start - 1]) &&
        !(ch === '_' && WORD_CHAR.test(text[j] ?? ' ')) &&
        (size === 2 ? run >= 2 : run % 2 === 1);
      if (closes) return j - size;
    } else {
      j++;
    }
  }
  unclosed.add(marker);
  return -1;
}

/** Parses `[label](url "title")` at `i`. Brackets in the label and parentheses in the URL may nest. */
function parseLink(text: string, i: number): { label: string; url: string; end: number } | null {
  const closing = (start: number, open: string, close: string) => {
    let depth = 0;
    for (let j = start; j < text.length; j++) {
      if (text[j] === '\\') j++;
      else if (text[j] === open) depth++;
      else if (text[j] === close && --depth === 0) return j;
    }
    return -1;
  };
  const labelEnd = closing(i, '[', ']');
  if (labelEnd === -1 || text[labelEnd + 1] !== '(') return null;
  const urlEnd = closing(labelEnd + 1, '(', ')');
  if (urlEnd === -1) return null;
  const target = text
    .slice(labelEnd + 2, urlEnd)
    .trim()
    .replace(/\s+(?:"[^"]*"|'[^']*')$/, '')
    .replace(/^<(.*)>$/, '$1')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1');
  return { label: inlinesToPlainText(parseInlines(text.slice(i + 1, labelEnd))), url: target, end: urlEnd + 1 };
}

export function parseInlines(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  const unclosed = new Set<string>();
  let i = 0;

  const pushText = (chunk: string) => {
    if (!chunk) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.type === 'text') {
      prev.text += chunk;
    } else {
      nodes.push({ type: 'text', text: chunk });
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // A backslash escapes punctuation only, so C:\Users keeps its backslash
    if (ch === '\\' && PUNCTUATION.test(text[i + 1] ?? '')) {
      pushText(text[i + 1]);
      i += 2;
      continue;
    }

    if (ch === '`') {
      const span = codeSpan(text, i);
      if (span) {
        nodes.push({ type: 'code', text: span.content });
        i = span.end;
      } else {
        const run = /^`+/.exec(text.slice(i))![0];
        pushText(run);
        i += run.length;
      }
      continue;
    }

    // Link [label](url) or image ![alt](url), which becomes a link to the image
    if (ch === '[' || (ch === '!' && text[i + 1] === '[')) {
      const link = parseLink(text, ch === '!' ? i + 1 : i);
      if (link) {
        nodes.push({ type: 'link', label: link.label, url: link.url });
        i = link.end;
        continue;
      }
    }

    if (ch === '<') {
      const autolink = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(text.slice(i));
      const lineBreak = /^<br\s*\/?>/i.exec(text.slice(i));
      if (autolink) {
        nodes.push({ type: 'link', label: autolink[1].replace(/^mailto:/i, ''), url: autolink[1] });
        i += autolink[0].length;
        continue;
      }
      if (lineBreak) {
        pushText(' ');
        i += lineBreak[0].length;
        continue;
      }
    }

    if (ch === '&') {
      const entity = /^&(amp|lt|gt|quot|apos|#39|nbsp);/.exec(text.slice(i, i + 8));
      if (entity) {
        pushText(ENTITIES[entity[1]]);
        i += entity[0].length;
        continue;
      }
    }

    if (ch === '*' || ch === '_' || ch === '~') {
      const run = new RegExp(`^\\${ch}+`).exec(text.slice(i))![0].length;
      if (run >= 2) {
        const end = findEmphasisEnd(text, i, 2, unclosed);
        if (end !== -1) {
          nodes.push({ type: ch === '~' ? 'strike' : 'bold', children: parseInlines(text.slice(i + 2, end)) });
          i = end + 2;
          continue;
        }
      } else if (ch !== '~') {
        const end = findEmphasisEnd(text, i, 1, unclosed);
        if (end !== -1) {
          nodes.push({ type: 'italic', children: parseInlines(text.slice(i + 1, end)) });
          i = end + 1;
          continue;
        }
      }
      pushText(text.slice(i, i + run));
      i += run;
      continue;
    }

    pushText(ch);
    i++;
  }

  return nodes;
}

export function inlinesToPlainText(inlines: InlineNode[]): string {
  return inlines
    .map((n) => {
      if (n.type === 'text' || n.type === 'code') return n.text;
      if (n.type === 'link') return n.label || n.url;
      return inlinesToPlainText(n.children);
    })
    .join('');
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isTableStart(lines: string[], i: number): boolean {
  if (!lines[i].includes('|') || i + 1 >= lines.length) return false;
  const cells = splitTableRow(lines[i + 1]);
  return cells.every((c) => /^:?-+:?$/.test(c)) && cells.length === splitTableRow(lines[i]).length;
}

const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\S.*)$/;
const EMPTY_LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s*$/;

function startsBlock(lines: string[], i: number): boolean {
  const t = lines[i].trim();
  return (
    !t ||
    /^(`{3,}|~{3,})/.test(t) ||
    /^#{1,6}\s+/.test(t) ||
    /^(-{3,}|\*{3,}|_{3,})$/.test(t) ||
    t.startsWith('>') ||
    LIST_ITEM.test(lines[i]) ||
    isTableStart(lines, i)
  );
}

export function parseMarkdown(markdown: string): BlockNode[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^(\s*)(`{3,}|~{3,})([^`]*)$/);
    if (fenceMatch) {
      const [, indent, fence, lang] = fenceMatch;
      const isClosing = (l: string) => {
        const t = l.trim();
        return t.length >= fence.length && t === fence[0].repeat(t.length);
      };
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !isClosing(lines[i])) {
        // A fence indented inside a list item indents its content by the same amount
        const lead = lines[i].length - lines[i].trimStart().length;
        codeLines.push(lines[i].slice(Math.min(lead, indent.length)));
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code', lang: lang.trim(), text: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // ATX Heading
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)(?:\s+#+)?$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        inlines: parseInlines(headingMatch[2]),
      });
      i++;
      continue;
    }

    // GFM Table
    if (isTableStart(lines, i)) {
      const headers = splitTableRow(trimmed).map((h) => parseInlines(h));
      i += 2;
      const rows: InlineNode[][][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        const rawCells = splitTableRow(lines[i]);
        const padded = Array.from({ length: headers.length }, (_, idx) => parseInlines(rawCells[idx] ?? ''));
        rows.push(padded);
        i++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'blockquote', inlines: parseInlines(quoteLines.join(' ')) });
      continue;
    }

    // List: nesting follows indentation, and unmarked lines continue the item above them
    if (LIST_ITEM.test(line)) {
      const items: { marker: string; level: number; text: string }[] = [];
      const indents: number[] = [];
      while (i < lines.length) {
        const match = lines[i].match(LIST_ITEM) ?? (items.length > 0 ? lines[i].match(EMPTY_LIST_ITEM) : null);
        if (match && !/^(-{3,}|\*{3,})$/.test(lines[i].trim())) {
          const indent = match[1].replace(/\t/g, '    ').length;
          while (indents.length > 0 && indent < indents[indents.length - 1]) indents.pop();
          if (indents.length === 0 || indent > indents[indents.length - 1] + 1) indents.push(indent);
          items.push({ marker: /\d/.test(match[2]) ? match[2] : '\u2022', level: indents.length - 1, text: match[4] ?? '' });
        } else if (items.length > 0 && !startsBlock(lines, i)) {
          items[items.length - 1].text += ` ${lines[i].trim()}`;
        } else {
          break;
        }
        i++;
      }
      blocks.push({
        type: 'list',
        items: items.map((item) => ({ marker: item.marker, level: item.level, inlines: parseInlines(item.text.trim()) })),
      });
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    do {
      paraLines.push(lines[i].trim());
      i++;
    } while (i < lines.length && !startsBlock(lines, i));
    // A backslash before a line break is markup; at the end of the paragraph it is text (C:\dir\)
    for (let n = 0; n < paraLines.length - 1; n++) paraLines[n] = paraLines[n].replace(/\\$/, '');
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', inlines: parseInlines(paraLines.join(' ')) });
    }
  }

  return blocks;
}
