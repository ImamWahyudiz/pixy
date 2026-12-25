import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createDefaultRegistry } from '../src/core/registry.js';

type Message = { id?: number | null; result?: any; error?: { code: number; message: string } };

class Client {
  readonly messages: Message[] = [];
  private readonly child: ChildProcess;
  private listeners: (() => void)[] = [];

  constructor(...args: string[]) {
    this.child = spawn(process.execPath, [path.resolve('dist/index.js'), 'mcp', ...args], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    readline.createInterface({ input: this.child.stdout! }).on('line', (line) => {
      this.messages.push(JSON.parse(line));
      this.listeners.splice(0).forEach((fn) => fn());
    });
  }

  send(message: unknown) {
    this.child.stdin!.write(`${JSON.stringify(message)}\n`);
  }

  run(id: number, toolId: string, args: Record<string, unknown>, extra = {}) {
    this.send({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'pixy_run', arguments: { toolId, args, ...extra } } });
  }

  async answer(id: number | null): Promise<Message> {
    for (;;) {
      const found = this.messages.find((m) => m.id === id);
      if (found) return found;
      await new Promise<void>((resolve) => this.listeners.push(resolve));
    }
  }

  async envelope(id: number) {
    return JSON.parse((await this.answer(id)).result.content[0].text);
  }

  close(): Promise<number | null> {
    return new Promise((resolve) => {
      this.child.on('close', resolve);
      this.child.stdin!.end();
    });
  }
}

describe('MCP server', { concurrency: true, timeout: 60_000 }, () => {
  let dir: string;
  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-mcp-test-'));
  });
  after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  it('previews a large result, saves it in full, and removes the file on exit', async () => {
    const file = path.join(dir, 'big.json');
    const rows = Array.from({ length: 5000 }, (_, i) => ({ i, text: 'x'.repeat(40) }));
    await fs.writeFile(file, JSON.stringify(rows));
    const client = new Client('--max-output', '5000');
    client.run(1, 'data.query', { inputPath: file, expression: '$[*]' });
    const text = (await client.answer(1)).result.content[0].text;
    assert.ok(text.length < 7000, String(text.length));
    const envelope = JSON.parse(text);
    assert.equal(envelope.meta.truncated, true);
    assert.equal(envelope.data.count, 5000);
    assert.match(envelope.data.result.at(-1), /more items/);
    const saved = /full result is in (.+?\.json)/.exec(envelope.warnings[0])![1];
    assert.equal(JSON.parse(await fs.readFile(saved, 'utf8')).result.length, 5000);
    assert.equal(await client.close(), 0);
    await assert.rejects(fs.access(saved));
  });

  it('removes files that a killed server left behind', async () => {
    const dead = spawn(process.execPath, ['-e', '']);
    await new Promise((resolve) => dead.on('exit', resolve));
    const stale = path.join(os.tmpdir(), `pixy-mcp-${dead.pid}-abcDEF`);
    const active = path.join(os.tmpdir(), `pixy-mcp-${process.pid}-abcDEF`);
    await fs.mkdir(stale);
    await fs.mkdir(active);
    try {
      const client = new Client();
      for (let n = 0; n < 100 && (await fs.stat(stale).catch(() => null)); n++) await new Promise((r) => setTimeout(r, 100));
      await client.close();
      await assert.rejects(fs.access(stale));
      await fs.access(active);
    } finally {
      await fs.rm(active, { recursive: true, force: true });
      await fs.rm(stale, { recursive: true, force: true });
    }
  });

  it('answers pings and other tools while a call waits, and cancels it', async () => {
    const client = new Client();
    const start = Date.now();
    client.run(1, 'net.wait-for', { target: `file:${path.join(dir, 'never')}`, timeout: 30_000 });
    client.run(2, 'crypto.cron', { expression: '0 0 * * *' });
    client.send({ jsonrpc: '2.0', id: 3, method: 'ping' });
    assert.deepEqual((await client.answer(3)).result, {});
    assert.equal((await client.envelope(2)).ok, true);
    client.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } });
    await client.close();
    assert.ok(Date.now() - start < 15_000);
    assert.equal(client.messages.some((m) => m.id === 1), false);
  });

  it('keeps the order of writes and gives parallel outputs different names', async () => {
    const file = path.join(dir, 'state.json');
    await fs.writeFile(file, '{}');
    const client = new Client();
    for (let i = 0; i < 8; i++) client.run(i, 'data.set', { inputPath: file, keyPath: `k${i}`, value: String(i), inPlace: true });
    client.run(100, 'data.query', { inputPath: file, expression: '$' });
    assert.equal(Object.keys((await client.envelope(100)).data.result[0]).length, 8);

    const svg = path.join(dir, 'x.svg');
    await fs.writeFile(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    for (let i = 200; i < 204; i++) client.run(i, 'svg.render', { inputPath: svg });
    const outputs = await Promise.all([200, 201, 202, 203].map(async (id) => (await client.envelope(id)).data.output));
    assert.equal(new Set(outputs).size, 4);
    await client.close();
  });

  it('can refuse to replace files, per call or for the whole server', async () => {
    const input = path.join(dir, 'in.json');
    const output = path.join(dir, 'out.yaml');
    await fs.writeFile(input, '{"a":1}');
    await fs.writeFile(output, 'mine');
    const args = { inputPath: input, to: 'yaml', output };
    const perCall = new Client();
    perCall.run(1, 'data.convert', args, { noClobber: true });
    assert.equal((await perCall.envelope(1)).error.code, 'OUTPUT_EXISTS');
    const wholeServer = new Client('--no-clobber');
    wholeServer.run(1, 'data.convert', args);
    assert.equal((await wholeServer.envelope(1)).error.code, 'OUTPUT_EXISTS');
    assert.equal(await fs.readFile(output, 'utf8'), 'mine');
    perCall.run(2, 'data.convert', args);
    assert.equal((await perCall.envelope(2)).ok, true);
    await Promise.all([perCall.close(), wholeServer.close()]);
  });

  it('starts relative paths at --cwd', async () => {
    await fs.mkdir(path.join(dir, 'work'));
    await fs.writeFile(path.join(dir, 'work', 'rel.json'), '{"a":7}');
    const client = new Client('--cwd', path.join(dir, 'work'));
    client.run(1, 'data.query', { inputPath: 'rel.json', expression: '$.a', first: true });
    assert.equal((await client.envelope(1)).data.result, 7);
    await client.close();
  });

  it('follows the protocol for versions, annotations and invalid messages', async () => {
    const client = new Client('--expose', 'img');
    const init = (id: number, protocolVersion: string) => {
      client.send({ jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion } });
      return client.answer(id);
    };
    assert.equal((await init(1, '2024-11-05')).result.protocolVersion, '2024-11-05');
    assert.equal((await init(2, '1999-01-01')).result.protocolVersion, '2025-11-25');
    client.send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const { tools } = (await client.answer(3)).result;
    const hints = Object.fromEntries(tools.map((t: any) => [t.name, t.annotations]));
    assert.equal(hints.pixy_catalog.readOnlyHint, true);
    assert.equal(hints.pixy_run.destructiveHint, true);
    assert.equal(hints.pixy_img_inspect.readOnlyHint, true);
    assert.equal(hints.pixy_img_compress.readOnlyHint, false);
    for (const bad of [null, 5, [], { jsonrpc: '2.0', id: null, method: 'ping' }]) client.send(bad);
    client.send({ jsonrpc: '2.0', id: 4 });
    client.send({ jsonrpc: '2.0', id: 99, result: {} });
    assert.equal((await client.answer(4)).error?.code, -32600);
    await client.close();
    assert.deepEqual(client.messages.filter((m) => m.id === null).map((m) => m.error?.code), Array(4).fill(-32600));
    assert.equal(client.messages.some((m) => m.id === 99), false);
  });

  it('finds tools by task words and rejects unknown domains', async () => {
    const registry = createDefaultRegistry();
    const first = (search: string) => registry.list({ search })[0]?.id;
    for (const [query, id] of [
      ['compress image', 'img.compress'],
      ['resize photo', 'img.transform'],
      ['hide passwords in a log', 'env.redact'],
      ['csv to json', 'data.convert'],
      ['unzip', 'net.archive'],
      ['excel', 'doc.xlsx-create'],
      ['favicon', 'img.favicon'],
      ['compare screenshots', 'img.diff'],
      ['merge pdf', 'doc.pdf-pages'],
      ['img.diff', 'img.diff'],
    ]) {
      assert.equal(first(query), id, `${query}: ${registry.list({ search: query }).map((t) => t.id)}`);
    }
    for (const none of ['qwertyuiop', 'constructor']) assert.deepEqual(registry.list({ search: none }), []);
    const client = new Client();
    client.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pixy_catalog', arguments: { domain: 'image' } } });
    const { error } = await client.envelope(1);
    assert.equal(error.code, 'INVALID_OPTION');
    assert.match(error.hint, /img/);
    await client.close();
  });
});
