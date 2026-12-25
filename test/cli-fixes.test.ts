import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { buildXml, parseXml } from '../src/lib/xml.js';
import { csvRowsToObjects, detectCsvDelimiter, parseCsv } from '../src/lib/csv.js';
import { dedupeBibRecords, parseBibtex } from '../src/lib/bib.js';

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve('dist/index.js');

async function run(...args: string[]) {
  let code = 0;
  let stdout: string;
  try {
    stdout = (await execFileAsync(process.execPath, [CLI_ENTRY, ...args, '--json'], { encoding: 'utf8' })).stdout;
  } catch (err) {
    ({ code, stdout } = err as { code: number; stdout: string });
  }
  return { code, ...JSON.parse(stdout) };
}

describe('CLI output formats, batches and data fidelity', { concurrency: 4 }, () => {
  let dir: string;
  const at = (name: string) => path.join(dir, name);
  const write = async (name: string, content: string | Buffer) => {
    await fs.writeFile(at(name), content);
    return at(name);
  };
  const solid = (color: string, width = 40, height = 30) =>
    sharp({ create: { width, height, channels: 4, background: color } });

  before(async () => {
    sharp.cache(false); // Its open handles would block deleting the folder on Windows
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-fixes-'));
    await solid('red').png().toFile(at('a.png'));
    const frames = await Promise.all(['red', 'lime', 'blue'].map((c) => solid(c).png().toBuffer()));
    const animation = await sharp(frames, { join: { animated: true } }).gif({ delay: [100, 200, 300] }).toBuffer();
    await write('anim.gif', animation);
    await sharp(animation, { animated: true }).webp({ lossless: true }).toFile(at('anim.webp'));
  });
  after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  it('writes the format that the -o extension names', async () => {
    const cases: [string[], string, string][] = [
      [['img', 'compress', at('a.png')], 'c.jpg', 'jpeg'],
      [['img', 'transform', at('a.png'), '--width', '10'], 't.webp', 'webp'],
      [['img', 'stitch', at('a.png'), at('a.png')], 's.jpg', 'jpeg'],
      [['svg', 'render', await write('x.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')], 'x.webp', 'webp'],
      [['diagram', 'render', await write('g.dot', 'digraph { a -> b }')], 'g.png', 'png'],
    ];
    await Promise.all(
      cases.map(async ([args, out, format]) => {
        const res = await run(...args, '-o', at(out));
        assert.equal(res.code, 0, JSON.stringify(res));
        assert.equal((await sharp(at(out)).metadata()).format, format, out);
      })
    );
    const conflict = await run('img', 'compress', at('a.png'), '-f', 'avif', '-o', at('no.jpg'));
    assert.deepEqual([conflict.code, conflict.error.code], [1, 'INVALID_OPTION']);
    const convert = await run('img', 'convert', at('a.png'), '--to', 'webp', '-o', at('no.jpg'));
    assert.deepEqual([convert.code, convert.error.code], [1, 'INVALID_OPTION']);
    const unsupported = await run('img', 'compress', at('a.png'), '-o', at('no.bmp'));
    assert.deepEqual([unsupported.code, unsupported.error.code], [1, 'UNSUPPORTED_FORMAT']);
    await assert.rejects(fs.access(at('no.jpg')));
  });

  it('puts white, not black, behind transparency in JPEG output', async () => {
    const clear = await write('clear.png', await solid('transparent').png().toBuffer());
    for (const cmd of ['compress', 'transform']) {
      await run('img', cmd, clear, '-o', at(`${cmd}.jpg`));
      const [r] = await sharp(at(`${cmd}.jpg`)).raw().toBuffer();
      assert.ok(r > 250, `${cmd}: ${r}`);
    }
  });

  it('keeps animations, and warns when a still output drops frames', async () => {
    const pages = async (file: string) => (await sharp(at(file)).metadata()).pages ?? 1;
    const cases: [string[], string, number][] = [
      [['img', 'compress', at('anim.webp')], 'a1.webp', 3],
      [['img', 'convert', at('anim.gif'), '--to', 'webp'], 'a2.webp', 3],
      [['img', 'transform', at('anim.gif'), '--width', '20', '--flop'], 'a3.gif', 3],
      [['img', 'convert', at('anim.gif'), '--to', 'png'], 'a4.png', 1],
      [['img', 'transform', at('anim.gif'), '--rotate', '90'], 'a5.gif', 1],
      [['img', 'transform', at('anim.gif'), '--flip'], 'a6.gif', 1],
    ];
    await Promise.all(
      cases.map(async ([args, out, expected]) => {
        const res = await run(...args, '-o', at(out));
        assert.equal(res.code, 0, JSON.stringify(res));
        assert.equal(await pages(out), expected, out);
        const warned = res.warnings.some((w: string) => w.includes('first'));
        assert.equal(warned, expected === 1, out);
      })
    );
    for (const file of ['a3.gif', 'a6.gif']) {
      const [r, g, b] = await sharp(at(file), { page: 0 }).raw().toBuffer();
      assert.ok(r > 200 && g < 60 && b < 60, `${file} starts with the wrong frame`);
    }
  });

  it('never makes a file larger in the same format', async () => {
    const small = await write('small.webp', await solid('red').webp({ quality: 1 }).toBuffer());
    const res = await run('img', 'compress', small, '-q', '100', '-o', at('small-out.webp'));
    assert.equal(res.data.files[0].keptOriginal, true);
    assert.ok(res.data.totalSavedBytes >= 0);
    assert.deepEqual(await fs.readFile(at('small-out.webp')), await fs.readFile(small));
    assert.equal(res.warnings.length, 1);
  });

  it('fails a batch only when every file fails, and reports the rest', async () => {
    await fs.mkdir(at('bad'));
    await write('bad/x.png', 'not an image');
    await write('bad/y.png', 'not an image');
    for (const args of [['compress'], ['convert', '--to', 'webp']]) {
      const [cmd, ...rest] = args;
      const all = await run('img', cmd, at('bad'), ...rest, '-o', at(`bad-${cmd}`));
      assert.deepEqual([all.code, all.error.code], [1, 'ALL_FILES_FAILED']);
    }
    await fs.copyFile(at('a.png'), at('bad/ok.png'));
    for (const args of [['compress'], ['convert', '--to', 'webp']]) {
      const [cmd, ...rest] = args;
      const some = await run('img', cmd, at('bad'), ...rest, '-o', at(`some-${cmd}`));
      assert.equal(some.code, 0);
      assert.deepEqual([some.data.files.length, some.data.failed.length], [1, 2]);
      assert.match(some.warnings.join(), /2 of 3/);
    }
  });

  it('reports wrong input as exit code 1', async () => {
    const junk = await write('junk.png', 'junk');
    const pdf = await write('junk.pdf', 'junk');
    const zip = await write('junk.zip', 'junk');
    const tgz = await write('junk.tgz', 'junk');
    const cases = [
      ['img', 'transform', junk],
      ['img', 'inspect', junk],
      ['img', 'compress', junk],
      ['img', 'favicon', junk],
      ['img', 'stitch', junk, junk],
      ['img', 'diff', junk, junk],
      ['img', 'transform', at('a.png'), '--crop', '0,0,999,999'],
      ['img', 'transform', at('a.png'), '--pad', '2', '--bg', 'nocolor'],
      ['img', 'transform', dir],
      ['svg', 'render', junk],
      ['doc', 'pdf-info', pdf],
      ['doc', 'pdf-extract', pdf],
      ['doc', 'pdf-pages', 'split', pdf],
      ['doc', 'office-extract', await write('junk.docx', 'junk')],
      ['net', 'archive', 'list', zip],
      ['net', 'archive', 'list', tgz],
      ['data', 'query', dir, '$'],
      ['data', 'query', at('missing.json'), '$'],
      ['env', 'redact', dir],
    ];
    await Promise.all(
      cases.map(async (args) => {
        const res = await run(...args);
        assert.equal(res.code, 1, `${args.slice(0, 3).join(' ')} -> ${JSON.stringify(res.error ?? res.data)}`);
      })
    );
  });

  it('honours --no-clobber in net archive', async () => {
    const file = await write('one.txt', 'new');
    const zip = await write('old.zip', 'old');
    const create = await run('net', 'archive', 'create', zip, file, '--no-clobber');
    assert.deepEqual([create.code, create.error.code], [1, 'OUTPUT_EXISTS']);
    assert.equal(await fs.readFile(zip, 'utf8'), 'old');

    await run('net', 'archive', 'create', at('ok.zip'), file);
    await fs.mkdir(at('dest'));
    await write('dest/one.txt', 'mine');
    const extract = await run('net', 'archive', 'extract', at('ok.zip'), '-o', at('dest'), '--no-clobber');
    assert.deepEqual([extract.code, extract.error.code], [1, 'OUTPUT_EXISTS']);
    assert.equal(await fs.readFile(at('dest/one.txt'), 'utf8'), 'mine');
  });

  it('reads UTF-16, BOM and commented JSON', async () => {
    const json = '{"a": 1}';
    const swapped = Buffer.from(`\ufeff${json}`, 'utf16le').swap16();
    for (const [name, content] of [
      ['u16le.json', Buffer.from(`\ufeff${json}`, 'utf16le')],
      ['u16be.json', swapped],
      ['bom.json', `\ufeff${json}`],
      ['tsconfig.json', '{\n  // note, "a"\n  "a": 1, /* x */\n}'],
    ] as const) {
      const res = await run('data', 'query', await write(name, content), '$.a', '--first');
      assert.equal(res.data?.result, 1, `${name}: ${JSON.stringify(res)}`);
    }
    const url = await run('data', 'get', await write('url.json', '{"u": "http://x/*y*/,}", /**/}'), 'u');
    assert.equal(url.error?.code ?? url.data.value, 'http://x/*y*/,}');
    const edit = await run('data', 'set', at('tsconfig.json'), 'a', '2');
    assert.deepEqual([edit.code, edit.error.code], [1, 'UNSUPPORTED_FORMAT']);
    const broken = await run('data', 'query', await write('broken.json', '{"a": }'), '$');
    assert.deepEqual([broken.code, broken.error.code], [1, 'PARSE_ERROR']);
  });

  it('keeps large integers in data convert, query, get and diff', async () => {
    const id = '12345678901234567890';
    const json = await write('ids.json', `{"id": ${id}, "n": 1.5}`);
    const yaml = await write('ids.yaml', `id: ${id}\nn: 1.5\n`);
    for (const to of ['json', 'yaml', 'xml']) {
      for (const input of [json, yaml]) {
        const res = await run('data', 'convert', input, '--to', to);
        assert.ok(res.data.content.includes(id), `${input} -> ${to}: ${res.data.content}`);
      }
    }
    const csv = await run('data', 'convert', await write('rows.json', `[{"id": ${id}}]`), '--to', 'csv');
    assert.equal(csv.data.content, `id\n${id}\n`);
    const raw = await execFileAsync(process.execPath, [CLI_ENTRY, 'data', 'get', yaml, 'id']);
    assert.equal(raw.stdout.trim(), id);
    const same = await run('data', 'diff', json, yaml);
    assert.equal(same.data.identical, true);
    const other = await run('data', 'diff', json, await write('ids2.json', '{"id": 12345678901234567891, "n": 1.5}'));
    assert.equal(other.data.changeCount, 1);
    const big = await write('big.toml', 'id = 9007199254740993\n');
    assert.match((await run('data', 'convert', big, '--to', 'json')).data.content, /9007199254740993/);
  });

  it('sees different TOML dates as different', async () => {
    const a = await write('d1.toml', 'd = 2024-01-01\ns = 1\n');
    const b = await write('d2.toml', 'd = 2025-01-01\ns = 1\n');
    assert.equal((await run('data', 'diff', a, b)).data.changeCount, 1);
    assert.equal((await run('data', 'diff', a, a)).data.identical, true);
    assert.match((await run('data', 'convert', a, '--to', 'xml')).data.content, /<d>2024-01-01<\/d>/);
  });

  it('reads every CSV column and detects the delimiter', async () => {
    assert.deepEqual(csvRowsToObjects(parseCsv('id,id,,id_2\n1,2,3,4,5\n\n6\n')), [
      { id: '1', id_3: '2', col_3: '3', id_2: '4', col_5: '5' },
      { id: '6', id_3: '', col_3: '', id_2: '', col_5: '' },
    ]);
    assert.deepEqual(parseCsv('a,b\n5" pipe,"x, ""y"""\n'), [['a', 'b'], ['5" pipe', 'x, "y"']]);
    assert.deepEqual(parseCsv('1, "Doe, Jane", "ok"\n'), [['1', 'Doe, Jane', 'ok']]);
    assert.throws(() => parseCsv('a\n"open\n'), /never closed/);
    assert.equal(detectCsvDelimiter('Full name (first | last | middle),age\nBob,3\n'), ',');
    assert.equal(detectCsvDelimiter('a;b\n1,5;2,5\n'), ';');
    assert.deepEqual(
      ['a,b', 'a;b;c', 'a\tb', '"x;y",b', 'a', 'a|b'].map(detectCsvDelimiter),
      [',', ';', '\t', ',', ',', '|']
    );
    const semi = await run('data', 'convert', await write('eu.csv', 'n;v\nx;1,5\n'), '--to', 'json', '--compact');
    assert.equal(semi.data.content, '[{"n":"x","v":"1,5"}]\n');
    const tsv = await run('data', 'convert', await write('t.tsv', 'n\tv\na,b\t1\n'), '--to', 'json', '--compact');
    assert.equal(tsv.data.content, '[{"n":"a,b","v":"1"}]\n');
  });

  it('builds XML that a parser accepts', () => {
    for (const data of [
      { 'first name': 1, '2024': 2, 'a<b': 3, '': 4 },
      { items: [1, 2] },
      { '@_x': { y: 1 } },
      { '#text': 'x' },
      [1, [2, [3]], null],
      { root: { t: 'bell\u0007 & <tag>', '@_a': 'x\n"y"' } },
      null,
      'text',
      {},
    ]) {
      for (const compact of [true, false]) parseXml(buildXml(data, { compact }));
    }
    const renamed: [string, string][] = [];
    buildXml({ 'first name': 1, ok: 2 }, { onRename: (r) => renamed.push(...r) });
    assert.deepEqual(renamed, [['first name', 'first_name']]);
  });

  it('decodes LaTeX, reads biblatex fields and merges title duplicates', () => {
    const [rec] = parseBibtex(
      '@string{j = "Journal"}@article{k, author = {M{\\"u}ller, J{\\\'e}r{\\^o}me and \\v{C}apek and S{\\o}ren \\ss}, ' +
        'title = "A " # {B \\& C}, journaltitle = j, date = {2021-03-04}, url = {https://x.io/a\\_b~c--d}}'
    );
    assert.deepEqual(
      [rec.authors, rec.title, rec.venue, rec.year, rec.url],
      ['Müller, Jérôme and Čapek and Søren ß', 'A B & C', 'Journal', '2021', 'https://x.io/a_b~c--d']
    );

    const entry = (key: string, title: string, doi = '', extra = '') =>
      `@article{${key}, title={${title}}, year={2020}${doi && `, doi={${doi}}`}${extra}}`;
    const dedupe = (...entries: string[]) => dedupeBibRecords(parseBibtex(entries.join('\n')), 'doi-title').records;
    for (const order of [[0, 1], [1, 0]]) {
      const pair = [entry('a', 'Same Title', '10.1/x'), entry('b', 'Same title.', '', ', url={https://u}')];
      const records = dedupe(...order.map((i) => pair[i]));
      assert.equal(records.length, 1);
      assert.deepEqual([records[0].doi, records[0].url], ['10.1/x', 'https://u']);
    }
    assert.equal(dedupe(entry('a', 'T', '10.1/x'), entry('b', 'T', '10.1/y')).length, 2);
    assert.equal(dedupe(entry('a', '論文一'), entry('b', '論文二')).length, 2);
  });

  it('pixy.exe passes arguments ending in a backslash', { skip: process.platform !== 'win32' }, async () => {
    const res = await execFileAsync(path.resolve('pixy.exe'), ['data', 'query', `${dir}\\`, '$', '--json']).catch((e) => e);
    const out = JSON.parse(res.stdout);
    assert.equal(out.error.code, 'NOT_A_FILE');
  });
});
