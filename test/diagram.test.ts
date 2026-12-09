import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';

sharp.cache(false);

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

describe('diagram domain commands', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-diagram-test-'));
    tempDirs.push(dir);
    return dir;
  }

  after(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('renders all 6 supported Mermaid types to SVG', async () => {
    const dir = await makeTempDir();
    const samples: Record<string, string> = {
      flow: 'flowchart LR\n  A[Start] --> B[End]',
      seq: 'sequenceDiagram\n  Alice->>Bob: Hello',
      state: 'stateDiagram-v2\n  [*] --> Active\n  Active --> [*]',
      cls: 'classDiagram\n  class Animal {\n    +String name\n  }',
      er: 'erDiagram\n  USER ||--o{ ORDER : places',
      xy: 'xychart-beta\n  x-axis [jan, feb, mar]\n  bar [10, 20, 30]',
    };

    for (const [name, content] of Object.entries(samples)) {
      const mmdPath = path.join(dir, `${name}.mmd`);
      const svgPath = path.join(dir, `${name}.svg`);
      await fs.writeFile(mmdPath, content, 'utf8');
      const res = await runCli(['diagram', 'render', mmdPath, '-f', 'svg', '-o', svgPath, '--json']);
      assert.equal(res.code, 0, `Failed rendering ${name}: ${res.stdout} ${res.stderr}`);
      const svg = await fs.readFile(svgPath, 'utf8');
      assert.match(svg, /<svg\b/);
    }
  });

  it('renders Mermaid flowchart to PNG with non-black flattened colors', async () => {
    const dir = await makeTempDir();
    const mmdPath = path.join(dir, 'flow.mmd');
    const pngPath = path.join(dir, 'flow.png');
    await fs.writeFile(mmdPath, 'flowchart LR\n  A[Client] --> B[Server]', 'utf8');

    const res = await runCli(['diagram', 'render', mmdPath, '-f', 'png', '-o', pngPath, '--json']);
    assert.equal(res.code, 0);

    const { data, info } = await sharp(pngPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.ok(info.width > 50 && info.height > 20);
    // Verify the image is not all-black (corner pixel should be light background in default theme)
    assert.ok(data[0] > 200 && data[1] > 200 && data[2] > 200, `Expected light background, got rgb(${data[0]},${data[1]},${data[2]})`);
  });

  it('diagram validate accepts flag/async syntax and rejects gibberish statements (exit 1)', async () => {
    const dir = await makeTempDir();

    const validPath = path.join(dir, 'ok.mmd');
    await fs.writeFile(validPath, 'flowchart TD\n  A --> B', 'utf8');
    const okRes = await runCli(['diagram', 'validate', validPath, '--json']);
    assert.equal(okRes.code, 0);
    assert.equal(JSON.parse(okRes.stdout).data.valid, true);

    const flagPath = path.join(dir, 'flag.mmd');
    await fs.writeFile(flagPath, 'flowchart LR\n  A>Flag Label] --> B', 'utf8');
    const flagRes = await runCli(['diagram', 'validate', flagPath, '--json']);
    assert.equal(flagRes.code, 0, flagRes.stdout);

    const asyncPath = path.join(dir, 'async.mmd');
    await fs.writeFile(asyncPath, 'sequenceDiagram\n  Alice-)Bob: async msg', 'utf8');
    const asyncRes = await runCli(['diagram', 'validate', asyncPath, '--json']);
    assert.equal(asyncRes.code, 0, asyncRes.stdout);

    const dottedPath = path.join(dir, 'dotted.mmd');
    await fs.writeFile(dottedPath, '---\ntitle: Net\n---\nflowchart LR\n  A -. label .-> B\n  B --o C\n  loop[Retry] --> done[OK]', 'utf8');
    const dottedRes = await runCli(['diagram', 'validate', dottedPath, '--json']);
    assert.equal(dottedRes.code, 0, dottedRes.stdout);

    const boxSeqPath = path.join(dir, 'box-seq.mmd');
    await fs.writeFile(boxSeqPath, 'sequenceDiagram\n  box Auth\n    participant A\n  end\n  A->>A: self', 'utf8');
    const boxRes = await runCli(['diagram', 'validate', boxSeqPath, '--json']);
    assert.equal(boxRes.code, 0, boxRes.stdout);

    const stateBadPath = path.join(dir, 'state-bad.mmd');
    await fs.writeFile(stateBadPath, 'stateDiagram-v2\n  completely bogus gibberish 123', 'utf8');
    const stateBadRes = await runCli(['diagram', 'validate', stateBadPath, '--json']);
    assert.equal(stateBadRes.code, 1);
    assert.equal(JSON.parse(stateBadRes.stdout).error.code, 'MERMAID_SYNTAX_ERROR');

    for (const [label, body] of [
      ['cls-gib', 'classDiagram\nthis is total gibberish'],
      ['cls-one', 'classDiagram\ngibberish'],
      ['er-gib', 'erDiagram\nthis is total gibberish'],
      ['er-one', 'erDiagram\ngibberish'],
    ]) {
      const p = path.join(dir, `${label}.mmd`);
      await fs.writeFile(p, body, 'utf8');
      const r = await runCli(['diagram', 'validate', p, '--json']);
      assert.equal(r.code, 1, `Expected exit 1 for ${label}`);
      assert.equal(JSON.parse(r.stdout).error.code, 'MERMAID_SYNTAX_ERROR');
    }

    const gibberishPath = path.join(dir, 'gibberish.mmd');
    await fs.writeFile(gibberishPath, 'flowchart TD\n  this is not valid mermaid at all 123', 'utf8');
    const gibRes = await runCli(['diagram', 'validate', gibberishPath, '--json']);
    assert.equal(gibRes.code, 1);
    assert.equal(JSON.parse(gibRes.stdout).error.code, 'MERMAID_SYNTAX_ERROR');

    const badPath = path.join(dir, 'bad.mmd');
    await fs.writeFile(badPath, 'flowchart TD\n  A -->\n  B -->> [[[', 'utf8');
    const badRes = await runCli(['diagram', 'validate', badPath, '--json']);
    assert.equal(badRes.code, 1);
    const badJson = JSON.parse(badRes.stdout);
    assert.equal(badJson.error.code, 'MERMAID_SYNTAX_ERROR');
    assert.equal(badJson.error.line, 2);

    const ganttPath = path.join(dir, 'gantt.mmd');
    await fs.writeFile(ganttPath, 'gantt\n  title Roadmap\n  Task :a1, 2026-01-01, 5d', 'utf8');
    const unsupRes = await runCli(['diagram', 'validate', ganttPath, '--json']);
    assert.equal(unsupRes.code, 3);
    const unsupJson = JSON.parse(unsupRes.stdout);
    assert.equal(unsupJson.error.code, 'UNSUPPORTED_DIAGRAM');
    assert.match(unsupJson.error.hint, /pixy pack install diagram-full/);
  });

  it('renders Graphviz DOT to PNG and reports line numbers on syntax error', async () => {
    const dir = await makeTempDir();
    const dotPath = path.join(dir, 'g.dot');
    const pngPath = path.join(dir, 'g.png');
    await fs.writeFile(dotPath, 'digraph G {\n  A -> B;\n}', 'utf8');

    const okRes = await runCli(['diagram', 'render', dotPath, '-t', 'dot', '-f', 'png', '-o', pngPath, '--json']);
    assert.equal(okRes.code, 0);
    const meta = await sharp(pngPath).metadata();
    assert.ok((meta.width ?? 0) > 10);

    const badDot = path.join(dir, 'bad.dot');
    await fs.writeFile(badDot, 'digraph G {\n  A -> ;\n}', 'utf8');
    const badRes = await runCli(['diagram', 'validate', badDot, '-t', 'dot', '--json']);
    assert.equal(badRes.code, 1);
    const badJson = JSON.parse(badRes.stdout);
    assert.equal(badJson.error.code, 'DOT_SYNTAX_ERROR');
    assert.equal(badJson.error.line, 2);
  });
});
