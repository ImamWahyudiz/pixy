import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, type DiffLine } from '../src/lib/line-diff.js';

const show = (rows: DiffLine[]) => rows.map((r) => ({ same: ' ', add: '+', del: '-' })[r.type] + r.line).join('|');

/** Length of the longest common subsequence, the slow and obvious way. */
function commonLines(a: string[], b: string[]): number {
  let row = new Array<number>(b.length + 1).fill(0);
  for (const line of a) {
    const next = [0];
    for (let j = 0; j < b.length; j++) next.push(line === b[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]));
    row = next;
  }
  return row[b.length];
}

describe('line diff', () => {
  it('marks only the changed lines', () => {
    assert.equal(show(diffLines('a\nb\nc', 'a\nnew\nb\nc')), ' a|+new| b| c');
    assert.equal(show(diffLines('a\nb\nc', 'a\nc')), ' a|-b| c');
    assert.equal(show(diffLines('a\nb\nc', 'a\nx\nc')), ' a|-b|+x| c');
    assert.equal(show(diffLines('a\r\nb', 'a\nb')), ' a| b');
    assert.equal(show(diffLines('', 'a\nb')), '+a|+b');
    assert.equal(show(diffLines('a', '')), '-a');
    assert.deepEqual(diffLines('', ''), []);
  });

  it('is correct and minimal for random texts', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 1500; round++) {
      const lines = () => Array.from({ length: 1 + random(12) }, () => 'abcd'[random(4)]);
      const [a, b] = [lines(), lines()];
      const rows = diffLines(a.join('\n'), b.join('\n'));
      const pick = (skip: DiffLine['type']) => rows.filter((r) => r.type !== skip).map((r) => r.line);
      assert.deepEqual(pick('add'), a);
      assert.deepEqual(pick('del'), b);
      assert.equal(rows.filter((r) => r.type === 'same').length, commonLines(a, b), `${a} / ${b}`);
    }
  });

  it('stays usable when the texts have nothing in common', () => {
    const text = (prefix: string) => Array.from({ length: 5000 }, (_, i) => prefix + i).join('\n');
    assert.equal(diffLines(text('a'), text('b')).length, 10_000);
  });
});
