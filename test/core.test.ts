import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { cleanPath } from '../src/core/io.js';
import { formatBanner, PIXY_BANNER_LINES } from '../src/core/banner.js';
import { settleTerminalBetweenPrompts } from '../src/interactive/wizard.js';

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve('dist/index.js');

async function runCli(
  args: string[],
  options: { input?: string; env?: Record<string, string> } = {}
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      env: { ...process.env, ...options.env },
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

describe('Core CLI & Agent-Native Contracts', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-core-test-'));
    tempDirs.push(dir);
    return dir;
  }

  after(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('cleanPath strips surrounding Windows drag-and-drop quotes', () => {
    assert.equal(cleanPath('  "C:\\My Images\\photo.png"  '), 'C:\\My Images\\photo.png');
    assert.equal(cleanPath(" 'test/input/b1ghl4.gif' "), 'test/input/b1ghl4.gif');
  });

  it('exits fast with code 1 when called with no arguments in non-TTY', async () => {
    const res = await runCli([]);
    assert.equal(res.code, 1);
    assert.match(res.stderr, /NO_COMMAND/);
  });

  it('supports catalog --json with strict JSON envelope', async () => {
    const res = await runCli(['catalog', '--json']);
    assert.equal(res.code, 0);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.tool, 'meta.catalog');
    assert.ok(Array.isArray(parsed.data.tools));
    assert.ok(parsed.data.tools.some((t: { id: string }) => t.id === 'img.diff'));
    assert.ok(parsed.data.tools.some((t: { id: string }) => t.id === 'svg.optimize'));
  });

  it('supports describe <toolId> --json and returns structured error for unknown tool', async () => {
    const okRes = await runCli(['describe', 'img.diff', '--json']);
    assert.equal(okRes.code, 0);
    const okJson = JSON.parse(okRes.stdout);
    assert.equal(okJson.ok, true);
    assert.equal(okJson.data.id, 'img.diff');
    assert.ok(okJson.data.inputSchema);

    const errRes = await runCli(['describe', 'nonexistent.tool', '--json']);
    assert.equal(errRes.code, 1);
    const errJson = JSON.parse(errRes.stdout);
    assert.equal(errJson.ok, false);
    assert.equal(errJson.error.code, 'TOOL_NOT_FOUND');
    assert.ok(errJson.error.hint);
  });

  it('prints agent-docs markdown', async () => {
    const res = await runCli(['agent-docs']);
    assert.equal(res.code, 0);
    assert.match(res.stdout, /Pixy CLI \(Agent Reference\)/);
    assert.match(res.stdout, /pixy catalog --json/);
  });

  it('supports legacy shorthand `pixy <gif> -q 80` (default compress dir and -o dir)', async () => {
    const dir = await makeTempDir();
    const res = await runCli(['test/input/b1ghl4.gif', '-q', '80', '-o', dir, '--json']);
    assert.equal(res.code, 0);
    const json = JSON.parse(res.stdout);
    assert.equal(json.ok, true);
    assert.equal(json.tool, 'img.compress');
    const outPath = json.data.files[0].output as string;
    assert.ok(path.isAbsolute(outPath));
    assert.equal(outPath, path.join(dir, 'b1ghl4.gif'));
    const stat = await fs.stat(outPath);
    assert.ok(stat.size > 0);

    // Without -o, writes safely to <parent>/compress/ with non-destructive numbering
    const copiedInput = path.join(dir, 'sample.gif');
    await fs.copyFile('test/input/b1ghl4.gif', copiedInput);
    const resDefault = await runCli([copiedInput, '-q', '80', '--json']);
    assert.equal(resDefault.code, 0);
    const defaultOut = JSON.parse(resDefault.stdout).data.files[0].output as string;
    assert.equal(defaultOut, path.join(dir, 'compress', 'sample.gif'));
  });

  it('explicit -o <file> overwrites by default and fails with code 1 under --no-clobber', async () => {
    const dir = await makeTempDir();
    const outFile = path.join(dir, 'custom.gif');

    const first = await runCli(['img', 'compress', 'test/input/b1ghl4.gif', '-o', outFile, '--json']);
    assert.equal(first.code, 0);

    const overwrite = await runCli(['img', 'compress', 'test/input/b1ghl4.gif', '-o', outFile, '--json']);
    assert.equal(overwrite.code, 0);

    const blocked = await runCli([
      'img',
      'compress',
      'test/input/b1ghl4.gif',
      '-o',
      outFile,
      '--no-clobber',
      '--json',
    ]);
    assert.equal(blocked.code, 1);
    const blockedJson = JSON.parse(blocked.stdout);
    assert.equal(blockedJson.ok, false);
    assert.equal(blockedJson.error.code, 'OUTPUT_EXISTS');
  });

  it('formats pixy block banner and respects PIXY_NO_BANNER / CI / non-TTY rules', async () => {
    const rendered = formatBanner({ color: false, version: '2.0.0', subtitle: 'Test' });
    for (const line of PIXY_BANNER_LINES) {
      assert.ok(rendered.includes(line));
    }
    assert.match(rendered, /v2\.0\.0 — Test/);

    const postRes = await execFileAsync(process.execPath, [path.resolve('dist/postinstall.js')], {
      env: { ...process.env, CI: '', PIXY_NO_BANNER: '' },
      encoding: 'utf8',
    });
    assert.ok(postRes.stdout.includes('█▀▀█ █ ▀▄▄▀ █  █'));

    const suppressedRes = await execFileAsync(process.execPath, [path.resolve('dist/postinstall.js')], {
      env: { ...process.env, PIXY_NO_BANNER: '1' },
      encoding: 'utf8',
    });
    assert.equal(suppressedRes.stdout, '');

    const helpRes = await runCli(['--help']);
    assert.equal(helpRes.code, 0);
    assert.ok(!helpRes.stdout.includes('█▀▀█'));
  });

  it('emits strict JSON envelope for Commander parse errors, choices, NaN, -o -, and preserves -h help', async () => {
    const missingArg = await runCli(['img', 'compress', '--json']);
    assert.equal(missingArg.code, 1);
    const missingJson = JSON.parse(missingArg.stdout);
    assert.equal(missingJson.ok, false);
    assert.equal(missingJson.error.code, 'CLI_PARSE_ERROR');

    const badChoice = await runCli(['img', 'compress', 'test/input/b1ghl4.gif', '-f', 'bogus', '--json']);
    assert.equal(badChoice.code, 1);
    assert.equal(JSON.parse(badChoice.stdout).error.code, 'INVALID_OPTION');

    const badNum = await runCli(['img', 'compress', 'test/input/b1ghl4.gif', '-q', 'abc', '--json']);
    assert.equal(badNum.code, 1);
    assert.equal(JSON.parse(badNum.stdout).error.code, 'INVALID_OPTION');

    const svgHelp = await runCli(['svg', 'render', '-h']);
    assert.equal(svgHelp.code, 0);
    assert.match(svgHelp.stdout, /--height <number>/);

    const dir = await makeTempDir();
    const shorthand = await runCli(['-q', '80', 'test/input/b1ghl4.gif', '-o', dir, '--json']);
    assert.equal(shorthand.code, 0);
    assert.equal(JSON.parse(shorthand.stdout).tool, 'img.compress');

    const cfgPath = path.join(dir, 'cfg.json');
    await fs.writeFile(cfgPath, '{"a":1}', 'utf8');
    const stdoutBlocked = await runCli(['data', 'convert', cfgPath, '--to', 'yaml', '-o', '-', '--json']);
    assert.equal(stdoutBlocked.code, 1);
    assert.equal(JSON.parse(stdoutBlocked.stdout).error.code, 'INVALID_OPTION');

    // Double stdout regression: -o - without --json prints once
    const singleOut = await runCli(['data', 'convert', cfgPath, '--to', 'yaml', '-o', '-']);
    assert.equal(singleOut.code, 0);
    assert.equal(singleOut.stdout.trim(), 'a: 1');

    // Numeric bounds enforced via CLI (exit 1, not 2) + empty numeric rejected
    const badDensity = await runCli(['svg', 'render', cfgPath, '--density', '0', '--json']);
    assert.equal(badDensity.code, 1);
    assert.equal(JSON.parse(badDensity.stdout).error.code, 'INVALID_OPTION');

    const emptyNum = await runCli(['svg', 'optimize', cfgPath, '-p', '', '--json']);
    assert.equal(emptyNum.code, 1);
    assert.equal(JSON.parse(emptyNum.stdout).error.code, 'INVALID_OPTION');

    // Binary -o - rejected cleanly without creating literal "-" file
    const binStdout = await runCli(['img', 'compress', 'test/input/b1ghl4.gif', '-o', '-', '--json']);
    assert.equal(binStdout.code, 1);
    assert.equal(JSON.parse(binStdout.stdout).error.code, 'INVALID_OPTION');
  });

  it('settleTerminalBetweenPrompts resumes paused TTY streams and skips non-TTY streams', async () => {
    let rawModeCalls: boolean[] = [];
    let resumed = false;
    await settleTerminalBetweenPrompts({
      isTTY: true,
      setRawMode: (mode: boolean) => {
        rawModeCalls.push(mode);
      },
      isPaused: () => true,
      resume: () => {
        resumed = true;
      },
    });
    assert.deepEqual(rawModeCalls, [false]);
    assert.equal(resumed, true);

    let nonTtyResumed = false;
    await settleTerminalBetweenPrompts({
      isTTY: false,
      isPaused: () => true,
      resume: () => {
        nonTtyResumed = true;
      },
    });
    assert.equal(nonTtyResumed, false);
  });
});
