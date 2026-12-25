export interface DiffLine {
  type: 'same' | 'add' | 'del';
  line: string;
}

// Memory grows with the square of the number of edits
const MAX_EDITS = 2000;

/**
 * Shortest line diff (Myers). Texts with more than MAX_EDITS changes get a coarse result instead:
 * everything between the common start and end is shown as removed and then added.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const split = (text: string) => (text === '' ? [] : text.replace(/\r\n/g, '\n').split('\n'));
  const a = split(before);
  const b = split(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;

  const same = (lines: string[]): DiffLine[] => lines.map((line) => ({ type: 'same', line }));
  return [
    ...same(a.slice(0, start)),
    ...diffMiddle(a.slice(start, a.length - end), b.slice(start, b.length - end)),
    ...same(a.slice(a.length - end)),
  ];
}

function diffMiddle(a: string[], b: string[]): DiffLine[] {
  const coarse = (): DiffLine[] => [
    ...a.map((line): DiffLine => ({ type: 'del', line })),
    ...b.map((line): DiffLine => ({ type: 'add', line })),
  ];
  if (a.length === 0 || b.length === 0) return coarse();

  // reach[k] is the furthest position in `a` on diagonal k = x - y after `edits` edits
  let reach = new Map<number, number>([[1, 0]]);
  const history: Map<number, number>[] = [];
  const goesDown = (r: Map<number, number>, k: number, edits: number) =>
    k === -edits || (k !== edits && r.get(k - 1)! < r.get(k + 1)!);

  let found = false;
  for (let edits = 0; !found; edits++) {
    if (edits > MAX_EDITS) return coarse();
    history.push(reach);
    const next = new Map<number, number>();
    for (let k = -edits; k <= edits; k += 2) {
      let x = goesDown(reach, k, edits) ? reach.get(k + 1)! : reach.get(k - 1)! + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++;
      next.set(k, x);
      if (x >= a.length && x - k >= b.length) found = true;
    }
    reach = next;
  }

  const out: DiffLine[] = [];
  let x = a.length;
  let y = b.length;
  for (let edits = history.length - 1; edits >= 0; edits--) {
    const prev = history[edits];
    const k = x - y;
    const down = goesDown(prev, k, edits);
    const prevX = prev.get(down ? k + 1 : k - 1)!;
    const prevY = prevX - (down ? k + 1 : k - 1);
    while (x > prevX && y > prevY && x > 0 && y > 0) {
      out.push({ type: 'same', line: a[--x] });
      y--;
    }
    if (edits > 0) out.push(down ? { type: 'add', line: b[--y] } : { type: 'del', line: a[--x] });
  }
  return out.reverse();
}
