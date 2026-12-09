import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { zipSync } from 'fflate';
import { packTar, unpackTar } from '../src/lib/tar.js';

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

describe('net domain commands', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-net-test-'));
    tempDirs.push(dir);
    return dir;
  }

  after(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('net port --free returns an available port and net port <port> detects listening PID', async () => {
    const freeRes = await runCli(['net', 'port', '--free', '--json']);
    assert.equal(freeRes.code, 0);
    const freePort = JSON.parse(freeRes.stdout).data.port as number;
    assert.ok(freePort > 0);

    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(freePort, '127.0.0.1', resolve));
    try {
      const checkRes = await runCli(['net', 'port', String(freePort), '--json']);
      assert.equal(checkRes.code, 0);
      const data = JSON.parse(checkRes.stdout).data;
      assert.equal(data.inUse, true);
      assert.ok(data.listeners.some((l: { pid: number }) => l.pid === process.pid));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('net wait-for succeeds for HTTP/file and times out with exit 1 on unreachable port', async () => {
    const dir = await makeTempDir();
    const marker = path.join(dir, 'ready.flag');
    await fs.writeFile(marker, 'ok', 'utf8');

    const fileRes = await runCli(['net', 'wait-for', `file:${marker}`, '--timeout', '2000', '--json']);
    assert.equal(fileRes.code, 0);
    assert.equal(JSON.parse(fileRes.stdout).data.ready, true);

    const server = http.createServer((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const addr = server.address() as net.AddressInfo;
      const httpRes = await runCli(['net', 'wait-for', `http://127.0.0.1:${addr.port}/`, '--status', '200', '--timeout', '3000', '--json']);
      assert.equal(httpRes.code, 0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const freeRes = await runCli(['net', 'port', '--free', '--json']);
    const unusedPort = JSON.parse(freeRes.stdout).data.port as number;
    const timeoutRes = await runCli(['net', 'wait-for', `tcp://127.0.0.1:${unusedPort}`, '--timeout', '300', '--interval', '100', '--json']);
    assert.equal(timeoutRes.code, 1);
    assert.equal(JSON.parse(timeoutRes.stdout).error.code, 'WAIT_TIMEOUT');
  });

  it('net archive creates, lists, extracts .zip & .tar.gz and blocks zip-slip traversal', async () => {
    const dir = await makeTempDir();
    const srcDir = path.join(dir, 'src');
    await fs.mkdir(path.join(srcDir, 'nested'), { recursive: true });
    await fs.writeFile(path.join(srcDir, 'hello.txt'), 'hello pixy', 'utf8');
    await fs.writeFile(path.join(srcDir, 'nested', 'data.json'), '{"ok":true}', 'utf8');

    for (const ext of ['zip', 'tar.gz']) {
      const archivePath = path.join(dir, `bundle.${ext}`);
      const extractDir = path.join(dir, `out-${ext.replace('.', '_')}`);

      const createRes = await runCli(['net', 'archive', 'create', archivePath, srcDir, '--json']);
      assert.equal(createRes.code, 0);

      const listRes = await runCli(['net', 'archive', 'list', archivePath, '--json']);
      assert.equal(listRes.code, 0);
      assert.equal(JSON.parse(listRes.stdout).data.count, 2);

      const extractRes = await runCli(['net', 'archive', 'extract', archivePath, '-o', extractDir, '--json']);
      assert.equal(extractRes.code, 0);
      const hello = await fs.readFile(path.join(extractDir, 'hello.txt'), 'utf8');
      assert.equal(hello, 'hello pixy');
    }

    // Zip-slip attack test
    const evilZip = path.join(dir, 'evil.zip');
    const evilDest = path.join(dir, 'safe-dest');
    const escapedTarget = path.join(dir, 'evil.txt');
    const evilBuf = zipSync({ '../evil.txt': new TextEncoder().encode('pwned') });
    await fs.writeFile(evilZip, Buffer.from(evilBuf));

    const evilRes = await runCli(['net', 'archive', 'extract', evilZip, '-o', evilDest, '--json']);
    assert.equal(evilRes.code, 1);
    assert.equal(JSON.parse(evilRes.stdout).error.code, 'UNSAFE_ARCHIVE_PATH');

    let escapedExists = true;
    try {
      await fs.access(escapedTarget);
    } catch {
      escapedExists = false;
    }
    assert.equal(escapedExists, false);

    // .tar.gz maxBytes limit + UTF-8 PAX long-path roundtrip
    const bigTarGz = path.join(dir, 'bundle.tar.gz');
    const tinyLimit = await runCli(['net', 'archive', 'list', bigTarGz, '--max-bytes', '5', '--json']);
    assert.equal(tinyLimit.code, 1);
    assert.equal(JSON.parse(tinyLimit.stdout).error.code, 'ARCHIVE_LIMIT_EXCEEDED');

    const utf8LongName = `nested/${'äöü-'.repeat(30)}file.txt`;
    const tarBuf = packTar([{ name: utf8LongName, data: Buffer.from('ok', 'utf8') }]);
    const unpacked = unpackTar(tarBuf);
    assert.equal(unpacked[0].name, utf8LongName);

    // Reject negative octal TAR header cleanly
    const badTar = Buffer.from(tarBuf);
    badTar.write('-1000\0\0\0\0\0\0\0', 124, 12, 'ascii');
    assert.throws(() => unpackTar(badTar), { code: 'INVALID_ARCHIVE' });
  });
});
