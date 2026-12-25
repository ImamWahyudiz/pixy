import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve('dist/index.js');

async function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], { encoding: 'utf8' });
    return { code: 0, stdout: res.stdout, stderr: res.stderr };
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
    };
  }
}

describe('data, web, and crypto domain commands', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-dwc-test-'));
    tempDirs.push(dir);
    return dir;
  }

  after(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('data convert handles JSON <-> YAML <-> TOML <-> CSV roundtrips', async () => {
    const dir = await makeTempDir();
    const csvPath = path.join(dir, 'rows.csv');
    const jsonPath = path.join(dir, 'rows.json');
    const yamlPath = path.join(dir, 'cfg.yaml');
    const tomlPath = path.join(dir, 'cfg.toml');

    await fs.writeFile(csvPath, 'name,note\n"Alice","hello, world"\n', 'utf8');
    const c2j = await runCli(['data', 'convert', csvPath, '--to', 'json', '-o', jsonPath, '--json']);
    assert.equal(c2j.code, 0);
    const parsedJson = JSON.parse(await fs.readFile(jsonPath, 'utf8'));
    assert.equal(parsedJson[0].note, 'hello, world');

    await fs.writeFile(yamlPath, 'app: pixy\nport: 3000\n', 'utf8');
    const y2t = await runCli(['data', 'convert', yamlPath, '--to', 'toml', '-o', tomlPath, '--json']);
    assert.equal(y2t.code, 0);
    const tomlText = await fs.readFile(tomlPath, 'utf8');
    assert.match(tomlText, /app = "pixy"/);
    assert.match(tomlText, /port = 3000/);

    const xmlPath = path.join(dir, 'cfg.xml');
    const xmlJsonPath = path.join(dir, 'cfg-from-xml.json');
    const j2x = await runCli(['data', 'convert', jsonPath, '--to', 'xml', '-o', xmlPath, '--json']);
    assert.equal(j2x.code, 0, j2x.stdout);
    const x2j = await runCli(['data', 'convert', xmlPath, '--to', 'json', '-o', xmlJsonPath, '--json']);
    assert.equal(x2j.code, 0, x2j.stdout);
    const roundXml = JSON.parse(await fs.readFile(xmlJsonPath, 'utf8'));
    assert.equal(roundXml.root.item.note, 'hello, world');

    // Multi-row JSON array -> single-root valid XML + lossless leading zero
    const multiArrPath = path.join(dir, 'multi.json');
    const multiXmlPath = path.join(dir, 'multi.xml');
    await fs.writeFile(multiArrPath, JSON.stringify([{ code: '01234' }, { code: '56789' }]), 'utf8');
    const m2x = await runCli(['data', 'convert', multiArrPath, '--to', 'xml', '-o', multiXmlPath, '--json']);
    assert.equal(m2x.code, 0, m2x.stdout);
    const xmlStr = await fs.readFile(multiXmlPath, 'utf8');
    const m2j = await runCli(['data', 'convert', multiXmlPath, '--to', 'json', '--json']);
    assert.equal(m2j.code, 0, m2j.stdout);
    const parsedMulti = JSON.parse(JSON.parse(m2j.stdout).data.content);
    assert.equal(parsedMulti.root.item[0].code, '01234');
    assert.ok(!xmlStr.includes('</root>\n<root>'));
  });

  it('data query evaluates safe RFC 9535 JSONPath filters', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'items.json');
    await fs.writeFile(
      file,
      JSON.stringify({
        items: [
          { name: 'pen', price: 2 },
          { name: 'laptop', price: 999 },
        ],
      }),
      'utf8'
    );

    const res = await runCli(['data', 'query', file, '$.items[?@.price > 10].name', '--json']);
    assert.equal(res.code, 0);
    assert.deepEqual(JSON.parse(res.stdout).data.result, ['laptop']);
  });

  it('data set and delete preserve YAML and TOML comments', async () => {
    const dir = await makeTempDir();
    const yamlPath = path.join(dir, 'config.yaml');
    await fs.writeFile(
      yamlPath,
      '# Main server config\nserver:\n  # HTTP port\n  port: 3000 # inline\n  legacy: true\n',
      'utf8'
    );

    const setYaml = await runCli(['data', 'set', yamlPath, 'server.port', '8080', '--in-place', '--json']);
    assert.equal(setYaml.code, 0);
    const delYaml = await runCli(['data', 'delete', yamlPath, 'server.legacy', '--in-place', '--json']);
    assert.equal(delYaml.code, 0);

    const updatedYaml = await fs.readFile(yamlPath, 'utf8');
    assert.match(updatedYaml, /# Main server config/);
    assert.match(updatedYaml, /# HTTP port/);
    assert.match(updatedYaml, /port: 8080 # inline/);
    assert.ok(!updatedYaml.includes('legacy'));

    const tomlPath = path.join(dir, 'config.toml');
    await fs.writeFile(tomlPath, '# App config\n[server]\nport = 3000 # keep me\n', 'utf8');
    const setToml = await runCli(['data', 'set', tomlPath, 'server.port', '9090', '--in-place', '--json']);
    assert.equal(setToml.code, 0);
    const updatedToml = await fs.readFile(tomlPath, 'utf8');
    assert.match(updatedToml, /# App config/);
    assert.match(updatedToml, /port = 9090 # keep me/);

    const nullToml = await runCli(['data', 'set', tomlPath, 'server.port', 'null', '--in-place', '--json']);
    assert.equal(nullToml.code, 1);
    assert.equal(JSON.parse(nullToml.stdout).error.code, 'INVALID_OPTION');

    const mapYaml = path.join(dir, 'responses.yaml');
    await fs.writeFile(mapYaml, 'responses:\n  "200":\n    description: OK\n', 'utf8');
    const setNumericKey = await runCli(['data', 'set', mapYaml, 'responses.200.description', 'Success', '--in-place', '--json']);
    assert.equal(setNumericKey.code, 0);
    const updatedMapYaml = await fs.readFile(mapYaml, 'utf8');
    assert.match(updatedMapYaml, /"200":/);
    assert.match(updatedMapYaml, /description: Success/);

    // Prototype pollution blocked + corrupt JSON/YAML exits 1 (PARSE_ERROR)
    const protoRes = await runCli(['data', 'set', mapYaml, '__proto__.pixyPolluted', 'pwned', '--json']);
    assert.equal(protoRes.code, 1);
    assert.equal(JSON.parse(protoRes.stdout).error.code, 'INVALID_PATH');

    const badJsonPath = path.join(dir, 'bad.json');
    await fs.writeFile(badJsonPath, '{bad json', 'utf8');
    const badGet = await runCli(['data', 'get', badJsonPath, 'a', '--json']);
    assert.equal(badGet.code, 1);
    assert.equal(JSON.parse(badGet.stdout).error.code, 'PARSE_ERROR');
  });

  it('data diff ignores key order and detects structural changes', async () => {
    const dir = await makeTempDir();
    const a = path.join(dir, 'a.json');
    const b = path.join(dir, 'b.json');
    const c = path.join(dir, 'c.json');
    await fs.writeFile(a, '{"b":2,"a":1}', 'utf8');
    await fs.writeFile(b, '{"a":1,"b":2}', 'utf8');
    await fs.writeFile(c, '{"a":1,"b":3}', 'utf8');

    const same = await runCli(['data', 'diff', a, b, '--json']);
    assert.equal(same.code, 0);
    assert.equal(JSON.parse(same.stdout).data.identical, true);

    const diff = await runCli(['data', 'diff', a, c, '--json']);
    assert.equal(diff.code, 0);
    const diffData = JSON.parse(diff.stdout).data;
    assert.equal(diffData.identical, false);
    assert.equal(diffData.ops[0].path, '/b');
  });

  it('data schema validates YAML/JSON and reports line/col on failure', async () => {
    const dir = await makeTempDir();
    const schemaPath = path.join(dir, 'schema.json');
    const validPath = path.join(dir, 'ok.yaml');
    const invalidPath = path.join(dir, 'bad.yaml');

    await fs.writeFile(
      schemaPath,
      JSON.stringify({
        type: 'object',
        required: ['port'],
        properties: { port: { type: 'integer', minimum: 1 } },
      }),
      'utf8'
    );
    await fs.writeFile(validPath, 'port: 3000\n', 'utf8');
    await fs.writeFile(invalidPath, 'name: pixy\nport: "not-a-number"\n', 'utf8');

    const okRes = await runCli(['data', 'schema', validPath, schemaPath, '--json']);
    assert.equal(okRes.code, 0);

    const badRes = await runCli(['data', 'schema', invalidPath, schemaPath, '--json']);
    assert.equal(badRes.code, 1);
    const badJson = JSON.parse(badRes.stdout);
    assert.equal(badJson.error.code, 'SCHEMA_VALIDATION_FAILED');
    assert.equal(badJson.error.line, 2);

    // Draft-07 auto-detection + multi-error reporting
    const draft7Schema = path.join(dir, 'draft7.schema.json');
    await fs.writeFile(
      draft7Schema,
      JSON.stringify({
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'object',
        required: ['host', 'port'],
        properties: { host: { type: 'string' }, port: { type: 'integer' } },
      }),
      'utf8'
    );
    const draft7Ok = await runCli(['data', 'schema', validPath, draft7Schema, '--json']);
    assert.equal(draft7Ok.code, 1);
    const d7Err = JSON.parse(draft7Ok.stdout);
    assert.equal(d7Err.error.code, 'SCHEMA_VALIDATION_FAILED');
    assert.match(d7Err.error.message, /error\(s\)/);
  });

  it('web color computes WCAG 2.1 contrast, auto-fixes AA contrast, and generates palette', async () => {
    const res = await runCli([
      'web',
      'color',
      '#777777',
      '--contrast',
      '#ffffff',
      '--fix-contrast',
      '#ffffff',
      '--level',
      'AA',
      '--palette',
      '--json',
    ]);
    assert.equal(res.code, 0);
    const data = JSON.parse(res.stdout).data;
    assert.equal(data.contrast.aa, false);
    assert.ok(data.fixedContrast.afterRatio >= 4.5);
    assert.ok(data.palette['500']);
  });

  it('crypto cron explains expression and computes timezone-aware next runs', async () => {
    const res = await runCli([
      'crypto',
      'cron',
      '0 9 * * 1-5',
      '--tz',
      'Asia/Jakarta',
      '--from',
      '2026-12-01T00:00:00Z',
      '-n',
      '3',
      '--json',
    ]);
    assert.equal(res.code, 0);
    const data = JSON.parse(res.stdout).data;
    assert.equal(data.nextRuns.length, 3);
    assert.match(data.explanation, /09:00/);
    assert.match(data.nextRuns[0].local, /\+7|GMT\+7/);

    const bad = await runCli(['crypto', 'cron', 'not a cron', '--json']);
    assert.equal(bad.code, 1);
    assert.equal(JSON.parse(bad.stdout).error.code, 'INVALID_CRON');
  });

  it('data set and delete leave every other number exactly as written', async () => {
    const dir = await makeTempDir();
    const cases: { file: string; before: string; after: string }[] = [
      {
        file: 'n.json',
        before: '{\n  "id": 12345678901234567890,\n  "ratio": 1.10,\n  "port": 1,\n  "old": 0\n}\n',
        after: '{\n  "id": 12345678901234567890,\n  "ratio": 1.10,\n  "port": 2\n}\n',
      },
      {
        file: 'n.yaml',
        before: 'id: 12345678901234567890\nratio: 1.10\nmode: 0o17\nmask: 0x1F\nport: 1\nold: 0\n',
        after: 'id: 12345678901234567890\nratio: 1.10\nmode: 0o17\nmask: 0x1F\nport: 2\n',
      },
      {
        file: 'n.toml',
        before: 'id = 9007199254740993\nratio = 1.10\nport = 1\nold = 0\n',
        after: 'id = 9007199254740993\nratio = 1.10\nport = 2\n',
      },
    ];
    for (const c of cases) {
      const file = path.join(dir, c.file);
      await fs.writeFile(file, c.before, 'utf8');
      const set = await runCli(['data', 'set', file, 'port', '2', '--in-place', '--json']);
      assert.equal(set.code, 0, set.stdout);
      const del = await runCli(['data', 'delete', file, 'old', '--in-place', '--json']);
      assert.equal(del.code, 0, del.stdout);
      assert.equal(await fs.readFile(file, 'utf8'), c.after);
    }
  });

  it('data set writes numeric-looking values as typed', async () => {
    const dir = await makeTempDir();
    const setAndRead = async (name: string, before: string, key: string, value: string) => {
      const file = path.join(dir, name);
      await fs.writeFile(file, before, 'utf8');
      const res = await runCli(['data', 'set', file, key, value, '--in-place', '--json']);
      assert.equal(res.code, 0, res.stdout);
      return fs.readFile(file, 'utf8');
    };

    assert.equal(await setAndRead('a.yaml', 'v: 1.50 # pin\n', 'v', '1.10'), 'v: 1.10 # pin\n');
    assert.equal(await setAndRead('b.yaml', 'v: 1.50\n', 'v', '2'), 'v: 2\n');
    assert.equal(await setAndRead('c.yaml', 'a: 1\n', 'zip', '00123'), 'a: 1\nzip: "00123"\n');
    assert.equal(await setAndRead('d.yaml', 'a: 1\n', 'b.id', '12345678901234567890'), 'a: 1\nb:\n  id: 12345678901234567890\n');
    assert.equal(
      await setAndRead('e.yaml', 'a: 1\n', 'b', '{"id":12345678901234567890,"l":[1.10]}'),
      'a: 1\nb:\n  id: 12345678901234567890\n  l:\n    - 1.10\n'
    );
    assert.equal(await setAndRead('a.json', '{\n  "v": 1\n}\n', 'v', '1.10'), '{\n  "v": 1.10\n}\n');
    assert.equal(await setAndRead('b.json', '{\n  "v": 1\n}\n', 'v', '00123'), '{\n  "v": "00123"\n}\n');
    // A number in the way of a deeper path is replaced by an object, as before.
    assert.equal(await setAndRead('c.json', '{\n  "v": 1.10\n}\n', 'v.x', '1'), '{\n  "v": {\n    "x": 1\n  }\n}\n');
    assert.equal(await setAndRead('a.toml', 'v = 1\n', 'v', '9007199254740993'), 'v = 9007199254740993\n');
    assert.equal(await setAndRead('b.toml', 'v = 1\n', 'v', '00123'), 'v = "00123"\n');
    assert.match(await setAndRead('c.toml', 'v = 1\n', 'v', '[1e30]'), /^v = \[ ?1(?:\.0)?e\+?30 ?\]\n$/);
  });

  it('data get reads large integers exactly and rejects invalid targets cleanly', async () => {
    const dir = await makeTempDir();
    const run = async (name: string, content: string, args: string[]) => {
      const file = path.join(dir, name);
      await fs.writeFile(file, content, 'utf8');
      return runCli(['data', args[0], file, ...args.slice(1), '--json']);
    };
    const errorCode = (stdout: string) => JSON.parse(stdout).error?.code;

    const toml = 'id = 9007199254740993\nn = 1\nlist = [9007199254740993]\nday = 2024-01-01\n';
    assert.match((await run('g.toml', toml, ['get', 'id'])).stdout, /"value": 9007199254740993\b/);
    assert.match((await run('g.toml', toml, ['get', 'list'])).stdout, /9007199254740993\b/);
    assert.equal(JSON.parse((await run('g.toml', toml, ['get', 'n'])).stdout).data.value, 1);
    assert.match((await run('g.toml', toml, ['get', 'day'])).stdout, /2024-01-01/);

    // TOML integers are signed 64-bit; other tools could not read anything larger.
    const tooBig = await run('b.toml', 'v = 1\n', ['set', 'v', '12345678901234567890']);
    assert.equal(tooBig.code, 1);
    assert.equal(errorCode(tooBig.stdout), 'INVALID_OPTION');

    const scalarRoot = await run('s.json', '1.10', ['set', 'a', '5']);
    assert.equal(scalarRoot.code, 1);
    assert.equal(errorCode(scalarRoot.stdout), 'INVALID_DOCUMENT');
    assert.equal(errorCode((await run('w.json', '{"id":1.10}', ['get', 'id.rawJSON'])).stdout), 'PATH_NOT_FOUND');
  });
});
