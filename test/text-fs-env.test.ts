import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import iconv from 'iconv-lite';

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

describe('text and env domain commands', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-tfe-test-'));
    tempDirs.push(dir);
    return dir;
  }

  after(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('text encoding detects UTF-16LE + CRLF and converts to UTF-8 no-BOM LF', async () => {
    const dir = await makeTempDir();
    const src = path.join(dir, 'ps.txt');
    const out = path.join(dir, 'clean.txt');
    await fs.writeFile(src, iconv.encode('hello\r\nworld\r\n', 'utf-16le', { addBOM: true }));

    const detect = await runCli(['text', 'encoding', src, '--json']);
    assert.equal(detect.code, 0);
    const detJson = JSON.parse(detect.stdout);
    assert.equal(detJson.data.encoding, 'utf16le');
    assert.equal(detJson.data.bom, true);
    assert.equal(detJson.data.lineEndings, 'crlf');

    const conv = await runCli(['text', 'encoding', src, '--to', 'utf8', '--eol', 'lf', '-o', out, '--json']);
    assert.equal(conv.code, 0);
    const outBuf = await fs.readFile(out);
    assert.equal(outBuf.toString('utf8'), 'hello\nworld\n');

    const stdoutConv = await runCli(['text', 'encoding', src, '--to', 'utf8', '--eol', 'lf', '-o', '-']);
    assert.equal(stdoutConv.code, 0);
    assert.equal(stdoutConv.stdout, 'hello\nworld\n');
  });

  it('env redact masks provider keys, JWTs, PEM, and DB passwords while keeping UUIDs and line numbers', async () => {
    const dir = await makeTempDir();
    const logPath = path.join(dir, 'leak.log');
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    const content = [
      'AWS_BEFORE=AKIAIOSFODNN7EXAMPLE',
      '-----BEGIN PRIVATE KEY-----',
      'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7',
      '-----END PRIVATE KEY-----',
      `request_id=${uuid}`,
      'GH=ghp_1234567890abcdef1234567890abcdef1234',
      'DB=postgres://admin:s3cr3tPass!@db.example.com:5432/prod',
      '{"api_key": "MySuperSecretApiKey_987654321"}',
      'JWT=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
    ].join('\n');
    await fs.writeFile(logPath, content, 'utf8');

    const res = await runCli(['env', 'redact', logPath, '--json']);
    assert.equal(res.code, 0);
    const data = JSON.parse(res.stdout).data;
    assert.ok(data.findingsCount >= 6);
    assert.ok(data.redactedText.includes(uuid));
    assert.ok(!data.redactedText.includes('MIIEvQIBADAN'));
    assert.ok(!data.redactedText.includes('AKIAIOSFODNN7EXAMPLE'));
    assert.ok(!data.redactedText.includes('s3cr3tPass!'));
    assert.ok(!data.redactedText.includes('MySuperSecretApiKey_987654321'));
    assert.ok(data.redactedText.includes('postgres://admin:[REDACTED]@db.example.com:5432/prod'));
    const awsFinding = data.findings.find((f: { rule: string; line: number }) => f.rule === 'aws-access-key');
    const ghFinding = data.findings.find((f: { rule: string; line: number }) => f.rule === 'github-token');
    assert.equal(awsFinding.line, 1);
    assert.equal(ghFinding.line, 6);

    // Multi-PEM exact line-number regression
    const multiPemPath = path.join(dir, 'multi-pem.log');
    await fs.writeFile(
      multiPemPath,
      [
        'AWS_KEY=AKIAIOSFODNN7EXAMPLE', // line 1
        '-----BEGIN PRIVATE KEY-----', // line 2
        'line3keydata',
        'line4keydata',
        '-----END PRIVATE KEY-----',
        'DB=postgres://admin:s3cr3tPass!@db.example.com:5432/prod', // line 6
        '-----BEGIN RSA PRIVATE KEY-----', // line 7
        'line8keydata',
        'line9keydata',
        'line10keydata',
        '-----END RSA PRIVATE KEY-----',
        'GH=ghp_1234567890abcdef1234567890abcdef1234', // line 12
        'API_SECRET=x9!kP@7mQ#2zL$8vR4wN', // line 13
      ].join('\n'),
      'utf8'
    );
    const multiRes = await runCli(['env', 'redact', multiPemPath, '--json']);
    assert.equal(multiRes.code, 0);
    const lines = (JSON.parse(multiRes.stdout).data.findings as { line: number }[]).map((f) => f.line).sort((a, b) => a - b);
    assert.deepEqual(lines, [1, 2, 6, 7, 12, 13]);
  });

  it('env check validates keys against .env.example without ever printing secret values', async () => {
    const dir = await makeTempDir();
    const envPath = path.join(dir, '.env');
    const examplePath = path.join(dir, '.env.example');
    const secretVal = 'SUPER_SECRET_TOKEN_XYZ_999';

    await fs.writeFile(examplePath, 'PORT=\nAPI_KEY=\nOPTIONAL_FLAG=\n', 'utf8');
    await fs.writeFile(envPath, `PORT=3000\nAPI_KEY=${secretVal}\nOPTIONAL_FLAG=\nEXTRA_KEY=1\n`, 'utf8');

    // Auto-discovers sibling .env.example and passes when all required keys exist
    const okRes = await runCli(['env', 'check', envPath, '--json']);
    assert.equal(okRes.code, 0, okRes.stderr);
    const okData = JSON.parse(okRes.stdout).data;
    assert.equal(okData.valid, true);
    assert.deepEqual(okData.missing, []);
    assert.deepEqual(okData.empty, ['OPTIONAL_FLAG']);
    assert.deepEqual(okData.extra, ['EXTRA_KEY']);
    assert.ok(!okRes.stdout.includes(secretVal) && !okRes.stderr.includes(secretVal));

    // --strict fails on empty/extra keys without leaking values
    const strictRes = await runCli(['env', 'check', envPath, examplePath, '--strict', '--json']);
    assert.equal(strictRes.code, 1);
    assert.equal(JSON.parse(strictRes.stdout).error.code, 'ENV_CHECK_FAILED');
    assert.ok(!strictRes.stdout.includes(secretVal) && !strictRes.stderr.includes(secretVal));

    // Missing required key fails with exit code 1
    await fs.writeFile(envPath, `PORT=3000\n`, 'utf8');
    const missRes = await runCli(['env', 'check', envPath, '--json']);
    assert.equal(missRes.code, 1);
    const missErr = JSON.parse(missRes.stdout).error;
    assert.equal(missErr.code, 'ENV_CHECK_FAILED');
    assert.match(missErr.message, /API_KEY/);
  });
});
