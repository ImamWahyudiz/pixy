import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectDataFormat } from '../src/lib/data-format.js';
import { queryJson } from '../src/lib/json-query.js';
import { parseJsonText } from '../src/lib/lossless-json.js';

describe('JSONPath on data with large integers', () => {
  // The first two ids are the same float
  const data = parseJsonText(
    '[{"id": 1234567890123456789, "n": "a"}, {"id": 1234567890123456790, "n": "b", "t": ["]?"]}, {"id": 7, "n": "c"}]',
    'exact-integers'
  ).value;
  const run = (expr: string) => JSON.stringify(queryJson(expr, data));

  it('filters on numbers and returns every digit', () => {
    assert.equal(run('$[?(@.id > 8)].n'), '["a","b"]');
    assert.equal(run("$[?(@.n == 'b')].id"), '[1234567890123456790]');
    assert.equal(run("$[?@.n == 'a']"), '[{"id":1234567890123456789,"n":"a"}]');
    assert.equal(run("$[?@.t[?@ == ']?']].id"), '[1234567890123456790]');
    assert.equal(run('$..id'), '[1234567890123456789,1234567890123456790,7]');
    assert.equal(run('$[0].*'), '[1234567890123456789,"a"]');
    assert.equal(run('$[1:]["id"]'), '[1234567890123456790,7]');
    assert.equal(queryJson('$', data).length, 1);
    assert.equal(queryJson('$..*', data).length, 11);
    assert.throws(() => queryJson('$[?', data));
  });
});

describe('format detection without a file name', () => {
  it('does not take XML or JSON for TOML', () => {
    for (const [text, format] of [
      ['<manifest\n  package="com.x"\n  a="1"/>', 'xml'],
      ['[1]', 'json'],
      ['[\n[1]\n]', 'json'],
      ['{\n"a": 1}', 'json'],
      ['[server]\nport = 1', 'toml'],
      ['[1]\nport = 1', 'toml'],
      ['a = 1', 'toml'],
      ['a: 1', 'yaml'],
      ['a;b\n1;2', 'csv'],
    ]) {
      assert.equal(detectDataFormat('', text), format, text);
    }
  });
});
