import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { flattenSvgCss } from '../src/lib/svg-flatten.js';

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

describe('svg domain & CSS flattening', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-svg-test-'));
    tempDirs.push(dir);
    return dir;
  }

  after(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('flattenSvgCss strips @import and resolves var() and 1-arg/2-arg color-mix()', () => {
    const raw = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" style="--bg:#ffffff;--fg:#000000;background:var(--bg)">
      <style>
        @import url('https://fonts.googleapis.com/css2?family=Inter');
        svg { --_line: var(--line, color-mix(in srgb, var(--fg) 50%, var(--bg))); --_mix2: color-mix(in srgb, #ff0000 50%, #0000ff 50%); }
      </style>
      <rect width="100" height="100" fill="var(--_mix2)" stroke="var(--_line)"/>
    </svg>`;

    const flat = flattenSvgCss(raw);
    assert.ok(!flat.includes('@import'));
    assert.ok(!flat.includes('var(--'));
    assert.ok(!flat.includes('color-mix('));
    // #ff0000 50% + #0000ff 50% => #800080 (or #7f007f depending on rounding)
    assert.match(flat, /fill="#800080"/i);
  });

  it('flattenSvgCss does not corrupt node text containing "Inter" such as "Interactive Wizard"', () => {
    const raw = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><style>text { font-family: 'Inter', sans-serif; }</style><g data-label="Interactive Wizard"><text>Interactive Wizard</text></g></svg>`;
    const flat = flattenSvgCss(raw);
    assert.ok(flat.includes('data-label="Interactive Wizard"'));
    assert.ok(flat.includes('>Interactive Wizard</text>'));
    assert.ok(flat.includes("'Segoe UI', Arial, sans-serif"));

    const singleQuoted = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 120 60" style="background-color:#112233"><text font-family='Inter, sans-serif'>Hi</text></svg>`;
    const flatSq = flattenSvgCss(singleQuoted);
    assert.ok(!flatSq.includes("font-family=''"));
    assert.match(flatSq, /<rect x="-10" y="-10" width="120" height="60" fill="#112233"\/>/);
  });

  it('svg render produces non-black colored pixels for CSS-var + color-mix SVG', async () => {
    const dir = await makeTempDir();
    const svgPath = path.join(dir, 'css-var.svg');
    const pngPath = path.join(dir, 'css-var.png');

    await fs.writeFile(
      svgPath,
      `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" style="--accent:#22c55e;">
        <rect x="0" y="0" width="64" height="64" fill="var(--accent)"/>
      </svg>`,
      'utf8'
    );

    const res = await runCli(['svg', 'render', svgPath, '-o', pngPath, '--json']);
    assert.equal(res.code, 0);

    const { data, info } = await sharp(pngPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.ok(info.width > 0);
    // Center pixel should be green (#22c55e => r=34, g=197, b=94), NOT black (0,0,0)!
    const cx = Math.floor(info.width / 2);
    const cy = Math.floor(info.height / 2);
    const idx = (cy * info.width + cx) * 4;
    assert.ok(data[idx + 1] > 150, `Expected green channel > 150, got ${data[idx + 1]}`);
    assert.ok(data[idx] < 80, `Expected red channel < 80, got ${data[idx]}`);
  });

  it('svg optimize reduces size while preserving viewBox', async () => {
    const dir = await makeTempDir();
    const svgPath = path.join(dir, 'raw.svg');
    const minPath = path.join(dir, 'min.svg');

    await fs.writeFile(
      svgPath,
      `<!-- comment to strip -->
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
        <metadata>unused metadata</metadata>
        <rect x="10.0000" y="10.0000" width="80.0000" height="80.0000" fill="#0ea5e9" />
      </svg>`,
      'utf8'
    );

    const res = await runCli(['svg', 'optimize', svgPath, '-o', minPath, '--json']);
    assert.equal(res.code, 0);
    const json = JSON.parse(res.stdout);
    assert.ok(json.data.outputBytes < json.data.inputBytes);
    const minSvg = await fs.readFile(minPath, 'utf8');
    assert.match(minSvg, /viewBox="0 0 100 100"/);
  });

  it('svg inspect extracts viewBox, counts, and flags <script>', async () => {
    const dir = await makeTempDir();
    const svgPath = path.join(dir, 'audit.svg');
    await fs.writeFile(
      svgPath,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/><script>alert(1)</script></svg>`,
      'utf8'
    );

    const res = await runCli(['svg', 'inspect', svgPath, '--json']);
    assert.equal(res.code, 0);
    const json = JSON.parse(res.stdout);
    assert.equal(json.data.viewBox, '0 0 24 24');
    assert.equal(json.data.pathCount, 1);
    assert.equal(json.data.hasScript, true);
    assert.ok(json.warnings.length > 0);
  });
});
