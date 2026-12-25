import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolvePackPackageEntry } from '../src/core/packs.js';
import { createDefaultRegistry } from '../src/core/registry.js';

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve('dist/index.js');

async function runCli(
  args: string[],
  env: Record<string, string> = {}
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      env: { ...process.env, ...env },
      encoding: 'utf8',
    });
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

async function runMcpSession(
  mcpArgs: string[],
  requests: unknown[]
): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_ENTRY, ...mcpArgs], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`MCP exited with ${code}: ${stderr}`));
        return;
      }
      const lines = stdout
        .trim()
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        // Answers may arrive in any order
        .sort((a, b) => Number(a.id) - Number(b.id));
      resolve(lines);
    });

    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
    child.stdin.end();
  });
}

describe('pack, media, and progressive MCP server', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-pmm-test-'));
    tempDirs.push(dir);
    return dir;
  }

  after(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('pack list shows 4 packs and media commands fail with exit code 3 when missing', async () => {
    const packsDir = await makeTempDir();
    const env = { PIXY_PACKS_DIR: packsDir };

    const listRes = await runCli(['pack', 'list', '--json'], env);
    assert.equal(listRes.code, 0);
    const packs = JSON.parse(listRes.stdout).data.packs as { name: string; installed: boolean }[];
    assert.equal(packs.length, 4);
    assert.ok(packs.every((p) => p.installed === false));

    const vidRes = await runCli(['media', 'video', 'probe', 'demo.mp4', '--json'], env);
    assert.equal(vidRes.code, 3);
    assert.equal(JSON.parse(vidRes.stdout).error.code, 'PACK_NOT_INSTALLED');
    assert.match(JSON.parse(vidRes.stdout).error.hint, /pixy pack install video/);

    const ocrRes = await runCli(['media', 'ocr', 'shot.png', '--json'], env);
    assert.equal(ocrRes.code, 3);
    assert.equal(JSON.parse(ocrRes.stdout).error.code, 'PACK_NOT_INSTALLED');
    assert.match(JSON.parse(ocrRes.stdout).error.hint, /pixy pack install ocr/);
  });

  it('pack verify validates SHA256 manifest, catches tampering, and pack remove deletes pack', async () => {
    const packsDir = await makeTempDir();
    const env = { PIXY_PACKS_DIR: packsDir };
    const packDir = path.join(packsDir, 'video', '7.1');
    const binRel = process.platform === 'win32' ? 'bin/ffmpeg.exe' : 'bin/ffmpeg';
    const binPath = path.join(packDir, binRel);

    await fs.mkdir(path.dirname(binPath), { recursive: true });
    const payload = Buffer.from('mock-ffmpeg-binary');
    await fs.writeFile(binPath, payload);
    const hash = crypto.createHash('sha256').update(payload).digest('hex');

    await fs.writeFile(
      path.join(packDir, 'pack.manifest.json'),
      JSON.stringify({
        name: 'video',
        version: '7.1',
        installedAt: new Date().toISOString(),
        files: { [binRel]: hash },
      }),
      'utf8'
    );

    const okVerify = await runCli(['pack', 'verify', 'video', '--json'], env);
    assert.equal(okVerify.code, 0);
    assert.equal(JSON.parse(okVerify.stdout).data.ok, true);

    // Tamper 1 byte
    await fs.writeFile(binPath, Buffer.from('tampered-ffmpeg-binary'));
    const badVerify = await runCli(['pack', 'verify', 'video', '--json'], env);
    assert.equal(badVerify.code, 1);
    assert.equal(JSON.parse(badVerify.stdout).error.code, 'PACK_CHECKSUM_MISMATCH');

    const remRes = await runCli(['pack', 'remove', 'video', '--json'], env);
    assert.equal(remRes.code, 0);
    assert.equal(JSON.parse(remRes.stdout).data.removed, true);
  });

  it('pixy mcp runs progressive 3-tool mode over stdio JSON-RPC 2.0', async () => {
    const responses = await runMcpSession(
      ['mcp'],
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'ping' },
        { jsonrpc: '2.0', id: 3, method: 'tools/list' },
        { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'pixy_catalog', arguments: { domain: 'web' } } },
        { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'pixy_describe', arguments: { toolId: 'web.color' } } },
        {
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: {
            name: 'pixy_run',
            arguments: { toolId: 'web.color', args: { color: '#777777', fixContrast: '#ffffff', level: 'AA' } },
          },
        },
      ]
    );

    assert.equal(responses.length, 6);
    const listRes = responses[2].result as { tools: { name: string }[] };
    assert.deepEqual(
      listRes.tools.map((t) => t.name),
      ['pixy_catalog', 'pixy_describe', 'pixy_run']
    );

    const runRes = responses[5].result as { isError: boolean; content: { text: string }[] };
    assert.equal(runRes.isError, false);
    const envelope = JSON.parse(runRes.content[0].text);
    assert.equal(envelope.ok, true);
    assert.ok(envelope.data.fixedContrast.afterRatio >= 4.5);
  });

  it('pixy mcp --expose web,crypto registers domain tools directly', async () => {
    const responses = await runMcpSession(
      ['mcp', '--expose', 'web,crypto'],
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      ]
    );

    const listRes = responses[1].result as { tools: { name: string }[] };
    const names = listRes.tools.map((t) => t.name);
    assert.ok(names.includes('pixy_catalog'));
    assert.ok(names.includes('pixy_web_color'));
    assert.ok(names.includes('pixy_crypto_cron'));
  });

  it('resolvePackPackageEntry resolves exports/main layouts for @hyzyla/pdfium, puppeteer-core, and tesseract.js', async () => {
    const root = await makeTempDir();
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'pixy-pack', private: true }), 'utf8');

    const pdfiumDir = path.join(root, 'node_modules', '@hyzyla', 'pdfium');
    await fs.mkdir(path.join(pdfiumDir, 'dist'), { recursive: true });
    await fs.writeFile(
      path.join(pdfiumDir, 'package.json'),
      JSON.stringify({ name: '@hyzyla/pdfium', exports: { '.': { import: './dist/index.esm.js', require: './dist/index.cjs' } } }),
      'utf8'
    );
    await fs.writeFile(path.join(pdfiumDir, 'dist', 'index.esm.js'), 'export {};', 'utf8');
    await fs.writeFile(path.join(pdfiumDir, 'dist', 'index.cjs'), 'module.exports = {};', 'utf8');
    assert.equal(path.basename(resolvePackPackageEntry(root, '@hyzyla/pdfium')), 'index.esm.js');

    const pptDir = path.join(root, 'node_modules', 'puppeteer-core');
    await fs.mkdir(path.join(pptDir, 'lib', 'puppeteer'), { recursive: true });
    await fs.writeFile(
      path.join(pptDir, 'package.json'),
      JSON.stringify({ name: 'puppeteer-core', exports: { '.': { import: './lib/puppeteer/puppeteer-core.js' } } }),
      'utf8'
    );
    await fs.writeFile(path.join(pptDir, 'lib', 'puppeteer', 'puppeteer-core.js'), 'export {};', 'utf8');
    assert.equal(path.basename(resolvePackPackageEntry(root, 'puppeteer-core')), 'puppeteer-core.js');

    const tessDir = path.join(root, 'node_modules', 'tesseract.js');
    await fs.mkdir(path.join(tessDir, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(tessDir, 'package.json'),
      JSON.stringify({ name: 'tesseract.js', main: 'src/index.js' }),
      'utf8'
    );
    await fs.writeFile(path.join(tessDir, 'src', 'index.js'), 'module.exports = {};', 'utf8');
    assert.equal(path.basename(resolvePackPackageEntry(root, 'tesseract.js')), 'index.js');
  });

  it('MCP pixy_run blocks "-" stdio, validates inputSchema, and attaches image blocks for PNG outputs', async () => {
    const dir = await makeTempDir();
    const jsonPath = path.join(dir, 'sample.json');
    const mmdPath = path.join(dir, 'flow.mmd');
    const pngOut = path.join(dir, 'flow.png');
    await fs.writeFile(jsonPath, '{"a":1}', 'utf8');
    await fs.writeFile(mmdPath, 'flowchart LR\n  A[Client] --> B[API]', 'utf8');

    const responses = await runMcpSession(
      ['mcp'],
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize' },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'pixy_run', arguments: { toolId: 'data.convert', args: { inputPath: jsonPath, to: 'yaml', output: '-' } } },
        },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'pixy_run', arguments: { toolId: 'data.convert', args: { inputPath: '-', to: 'yaml' } } },
        },
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'pixy_run', arguments: { toolId: 'web.color', args: { color: '#fff', bogusFlag: 123 } } },
        },
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'pixy_run', arguments: { toolId: 'diagram.render', args: { inputPath: mmdPath, format: 'png', output: pngOut } } },
        },
      ]
    );

    assert.equal(responses.length, 5);
    const outDash = responses[1].result as { isError: boolean; content: { text: string }[] };
    assert.equal(outDash.isError, true);
    assert.equal(JSON.parse(outDash.content[0].text).error.code, 'INVALID_OPTION');

    const inDash = responses[2].result as { isError: boolean; content: { text: string }[] };
    assert.equal(inDash.isError, true);
    assert.equal(JSON.parse(inDash.content[0].text).error.code, 'INVALID_OPTION');

    const badSchema = responses[3].result as { isError: boolean; content: { text: string }[] };
    assert.equal(badSchema.isError, true);
    assert.equal(JSON.parse(badSchema.content[0].text).error.code, 'INVALID_ARGUMENTS');

    const pngRes = responses[4].result as { isError: boolean; content: { type: string; text?: string; mimeType?: string; data?: string }[] };
    assert.equal(pngRes.isError, false);
    assert.equal(pngRes.content.length, 2);
    assert.equal(pngRes.content[1].type, 'image');
    assert.equal(pngRes.content[1].mimeType, 'image/png');
    assert.ok((pngRes.content[1].data ?? '').length > 50);

    // Additional MCP hardening: whitespace " - " bypass blocked, invalid wrapper rejected, integer port allowed
    const extraResponses = await runMcpSession(
      ['mcp'],
      [
        {
          jsonrpc: '2.0',
          id: 10,
          method: 'tools/call',
          params: { name: 'pixy_run', arguments: { toolId: 'data.convert', args: { inputPath: jsonPath, to: 'yaml', output: ' - ' } } },
        },
        {
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: { name: 'pixy_run', arguments: { toolId: 'pack.list', args: 'bad' } },
        },
        {
          jsonrpc: '2.0',
          id: 12,
          method: 'tools/call',
          params: { name: 'pixy_run', arguments: { toolId: 'net.port', args: { port: 59999 } } },
        },
      ]
    );
    assert.equal(extraResponses.length, 3);
    assert.equal((extraResponses[0].result as { isError: boolean }).isError, true);
    assert.equal((extraResponses[1].result as { isError: boolean }).isError, true);
    assert.equal((extraResponses[2].result as { isError: boolean }).isError, false);
  });

  it('pixy_catalog schema dynamically lists all domains including meta and filters meta tools', async () => {
    const expectedDomains = createDefaultRegistry().domains();
    const responses = await runMcpSession(
      ['mcp'],
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'pixy_catalog', arguments: { domain: 'meta' } } },
      ]
    );

    assert.equal(responses.length, 3);
    const listRes = responses[1].result as {
      tools: { name: string; inputSchema: { properties: { domain: { description: string } } } }[];
    };
    const catalogTool = listRes.tools.find((t) => t.name === 'pixy_catalog');
    assert.ok(catalogTool);
    const domainDesc = catalogTool.inputSchema.properties.domain.description;
    for (const d of expectedDomains) {
      assert.ok(domainDesc.includes(d), `Expected domain "${d}" in pixy_catalog description: ${domainDesc}`);
    }

    const callRes = responses[2].result as { isError: boolean; content: { text: string }[] };
    assert.equal(callRes.isError, false);
    const envelope = JSON.parse(callRes.content[0].text);
    const ids = (envelope.data.tools as { id: string }[]).map((t) => t.id);
    assert.deepEqual(ids, ['meta.catalog', 'meta.describe', 'meta.agent-docs']);
  });
});
