import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { type BlockNode, inlinesToPlainText, parseInlines, parseMarkdown } from '../src/lib/markdown.js';
import { buildPdfFromMarkdown } from '../src/lib/pdf-writer.js';

const plain = (md: string) => inlinesToPlainText(parseInlines(md));
const types = (md: string) => parseInlines(md).map((n) => n.type);

describe('markdown parser', () => {
  it('keeps marker characters that are not markup', () => {
    for (const text of [
      'user_id and order_id',
      'a__b__c and _x',
      '2 * 3 * 4',
      'C:\\Users\\new_file',
      'cost ~~ 5 and ~/x~',
      'a ` b',
      '5 < 6 & 7',
      '[note] (x)',
      'snake_case_é_name',
    ]) {
      assert.equal(plain(text), text);
      assert.deepEqual(types(text), ['text']);
    }
  });

  it('parses emphasis, code, links and escapes', () => {
    assert.deepEqual(parseInlines('_a_ **b_c** ***d*** ~~e~~'), [
      { type: 'italic', children: [{ type: 'text', text: 'a' }] },
      { type: 'text', text: ' ' },
      { type: 'bold', children: [{ type: 'text', text: 'b_c' }] },
      { type: 'text', text: ' ' },
      { type: 'bold', children: [{ type: 'italic', children: [{ type: 'text', text: 'd' }] }] },
      { type: 'text', text: ' ' },
      { type: 'strike', children: [{ type: 'text', text: 'e' }] },
    ]);
    assert.deepEqual(parseInlines('*a **b** c*')[0].type, 'italic');
    assert.deepEqual(parseInlines('`a_b_` ``x`y``'), [
      { type: 'code', text: 'a_b_' },
      { type: 'text', text: ' ' },
      { type: 'code', text: 'x`y' },
    ]);
    assert.deepEqual(parseInlines('[a [b] **c**](https://x.io/a_(b) "T")'), [
      { type: 'link', label: 'a [b] c', url: 'https://x.io/a_(b)' },
    ]);
    assert.equal(plain('\\*x\\* &lt;b&gt; &amp;amp;'), '*x* <b> &amp;');
  });

  it('keeps list numbers, nesting and wrapped lines', () => {
    const [list] = parseMarkdown('3. three\n   more\n   - inner\n4. four') as Extract<BlockNode, { type: 'list' }>[];
    assert.deepEqual(
      list.items.map((i) => [i.marker, i.level, inlinesToPlainText(i.inlines)]),
      [
        ['3.', 0, 'three more'],
        ['\u2022', 1, 'inner'],
        ['4.', 0, 'four'],
      ]
    );
  });

  it('keeps code fences inside longer fences', () => {
    assert.deepEqual(parseMarkdown('````md\n```js\n  a\n```\n````'), [
      { type: 'code', lang: 'md', text: '```js\n  a\n```' },
    ]);
  });

  it('keeps a final backslash and empty list items', () => {
    const text = (md: string) => parseMarkdown(md).flatMap((b) => ('inlines' in b ? [inlinesToPlainText(b.inlines)] : []));
    assert.deepEqual(text('see C:\\dir\\'), ['see C:\\dir\\']);
    assert.deepEqual(text('one\\\ntwo'), ['one two']);
    const [list] = parseMarkdown('- a\n-\n- b') as Extract<BlockNode, { type: 'list' }>[];
    assert.deepEqual(list.items.map((i) => inlinesToPlainText(i.inlines)), ['a', '', 'b']);
  });

  it('parses a long line of unclosed markers quickly', () => {
    for (const part of ['*a ', '**a ', '_a ', '~~a ']) {
      const start = Date.now();
      assert.equal(inlinesToPlainText(parseInlines(part.repeat(20_000))), part.repeat(20_000));
      assert.ok(Date.now() - start < 2000, `${part}: ${Date.now() - start} ms`);
    }
    assert.equal(inlinesToPlainText(parseInlines('**** *a **b** c')), '**** *a b c');
  });

  it('ends on any input', () => {
    for (const md of ['```', '*', '- ', '-', '| a |', '|a|\n|-|', '>', '1.', '#', '**', '[', '![', '<', '\\', '~~~', '    x', '- a\n---\n- b']) {
      assert.ok(Array.isArray(parseMarkdown(md)), md);
    }
  });

  it('reports the characters a PDF cannot show', async () => {
    const latin = await buildPdfFromMarkdown('caf\u00e9 \u2014 \u201cq\u201d \u20ac \u2022 \u2192 \u200b x');
    assert.deepEqual(latin.lostCharacters, []);
    const other = await buildPdfFromMarkdown('\u65e5\u672c \u0101 \u{1F600}\n\n```\n\u65e5\n```');
    assert.deepEqual(other.lostCharacters, ['\u65e5', '\u672c', '\u0101', '\u{1F600}']);
  });
});
