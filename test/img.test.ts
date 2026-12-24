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

async function createSamplePng(filePath: string, rgb: [number, number, number], w = 64, h = 64): Promise<void> {
  const buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = rgb[0];
    buf[i * 4 + 1] = rgb[1];
    buf[i * 4 + 2] = rgb[2];
    buf[i * 4 + 3] = 255;
  }
  await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toFile(filePath);
}

describe('img domain commands', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-img-test-'));
    tempDirs.push(dir);
    return dir;
  }

  after(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('img compress converts PNG to WebP and AVIF', async () => {
    const dir = await makeTempDir();
    const src = path.join(dir, 'sample.png');
    await createSamplePng(src, [20, 120, 220], 128, 128);

    const webpOut = path.join(dir, 'out.webp');
    const resWebp = await runCli(['img', 'compress', src, '-f', 'webp', '-q', '80', '-o', webpOut, '--json']);
    assert.equal(resWebp.code, 0);
    assert.equal((await sharp(webpOut).metadata()).format, 'webp');

    const avifOut = path.join(dir, 'out.avif');
    const resAvif = await runCli(['img', 'compress', src, '-f', 'avif', '-q', '60', '-o', avifOut, '--json']);
    assert.equal(resAvif.code, 0);
    assert.equal((await sharp(avifOut).metadata()).format, 'heif');
  });

  it('img transform supports resize and --zoom x,y,w,h', async () => {
    const dir = await makeTempDir();
    const src = path.join(dir, 'grid.png');
    await createSamplePng(src, [240, 80, 40], 100, 100);

    const zoomed = path.join(dir, 'zoomed.png');
    const res = await runCli(['img', 'transform', src, '--zoom', '10,10,20,20', '--scale', '3', '-o', zoomed, '--json']);
    assert.equal(res.code, 0);
    const meta = await sharp(zoomed).metadata();
    assert.equal(meta.width, 60);
    assert.equal(meta.height, 60);
  });

  it('img inspect returns dimensions and MMCQ palette', async () => {
    const dir = await makeTempDir();
    const src = path.join(dir, 'inspect.png');
    await createSamplePng(src, [10, 200, 100], 48, 32);

    const res = await runCli(['img', 'inspect', src, '--colors', '4', '--json']);
    assert.equal(res.code, 0);
    const json = JSON.parse(res.stdout);
    assert.equal(json.data.width, 48);
    assert.equal(json.data.height, 32);
    assert.ok(json.data.palette.length >= 1);
    assert.match(json.data.palette[0].hex, /^#[0-9a-f]{6}$/);
  });

  it('img diff detects identical vs modified images and rejects mismatched sizes', async () => {
    const dir = await makeTempDir();
    const imgA = path.join(dir, 'a.png');
    const imgB = path.join(dir, 'b.png');
    const imgDiffSize = path.join(dir, 'small.png');
    const diffOut = path.join(dir, 'diff.png');

    await createSamplePng(imgA, [50, 100, 150], 32, 32);
    await createSamplePng(imgB, [200, 50, 50], 32, 32);
    await createSamplePng(imgDiffSize, [50, 100, 150], 16, 16);

    const same = await runCli(['img', 'diff', imgA, imgA, '--no-image', '--json']);
    assert.equal(same.code, 0);
    assert.equal(JSON.parse(same.stdout).data.identical, true);

    const diff = await runCli(['img', 'diff', imgA, imgB, '-o', diffOut, '--json']);
    assert.equal(diff.code, 0);
    const diffJson = JSON.parse(diff.stdout);
    assert.equal(diffJson.data.identical, false);
    assert.ok(diffJson.data.mismatchPercent > 0);
    assert.equal((await sharp(diffOut).metadata()).width, 32);

    const mismatch = await runCli(['img', 'diff', imgA, imgDiffSize, '--json']);
    assert.equal(mismatch.code, 1);
    assert.equal(JSON.parse(mismatch.stdout).error.code, 'DIMENSION_MISMATCH');
  });

  it('img favicon generates valid binary ICO header, PWA icons, and manifest', async () => {
    const dir = await makeTempDir();
    const src = path.join(dir, 'logo.png');
    const outDir = path.join(dir, 'favicons');
    await createSamplePng(src, [14, 165, 233], 256, 256);

    const res = await runCli(['img', 'favicon', src, '-o', outDir, '--name', 'PixyApp', '--json']);
    assert.equal(res.code, 0);
    const json = JSON.parse(res.stdout);
    assert.ok(json.data.htmlTags.length >= 5);

    const icoBuf = await fs.readFile(path.join(outDir, 'favicon.ico'));
    assert.equal(icoBuf.readUInt16LE(0), 0); // reserved
    assert.equal(icoBuf.readUInt16LE(2), 1); // type = ICO
    assert.equal(icoBuf.readUInt16LE(4), 3); // 3 frames (16, 32, 48)

    const manifest = JSON.parse(await fs.readFile(path.join(outDir, 'site.webmanifest'), 'utf8'));
    assert.equal(manifest.name, 'PixyApp');

    const badFav = await runCli(['img', 'favicon', src, '-o', '-', '--json']);
    assert.equal(badFav.code, 1);
    assert.equal(JSON.parse(badFav.stdout).error.code, 'INVALID_OPTION');
  });

  it('img compress <dir> -o <outDir> writes directly into <outDir> without nested compress/', async () => {
    const dir = await makeTempDir();
    const inDir = path.join(dir, 'in');
    const outDir = path.join(dir, 'out');
    await fs.mkdir(inDir, { recursive: true });
    await createSamplePng(path.join(inDir, 'a.png'), [10, 20, 30], 32, 32);

    const res = await runCli(['img', 'compress', inDir, '-o', outDir, '--json']);
    assert.equal(res.code, 0);
    const outFile = JSON.parse(res.stdout).data.files[0].output as string;
    assert.equal(outFile, path.join(outDir, 'a.webp'));
  });

  it('img stitch combines multiple images horizontally with labels and as a grid', async () => {
    const dir = await makeTempDir();
    const img1 = path.join(dir, 'one.png');
    const img2 = path.join(dir, 'two.png');
    const img3 = path.join(dir, 'three.png');
    const outH = path.join(dir, 'stitched_h.png');
    const outGrid = path.join(dir, 'stitched_grid.png');

    await createSamplePng(img1, [200, 40, 40], 40, 30);
    await createSamplePng(img2, [40, 200, 40], 40, 30);
    await createSamplePng(img3, [40, 40, 200], 40, 30);

    const hRes = await runCli([
      'img',
      'stitch',
      img1,
      img2,
      '--gap',
      '10',
      '--labels',
      'Before,After',
      '-o',
      outH,
      '--json',
    ]);
    assert.equal(hRes.code, 0, hRes.stderr);
    const hData = JSON.parse(hRes.stdout).data;
    assert.equal(hData.width, 40 + 40 + 10 * 3);
    assert.equal(hData.height, 30 + 28 + 10 * 2);

    const gRes = await runCli(['img', 'stitch', img1, img2, img3, '--cols', '2', '--gap', '5', '-o', outGrid, '--json']);
    assert.equal(gRes.code, 0, gRes.stderr);
    const gData = JSON.parse(gRes.stdout).data;
    assert.equal(gData.direction, 'grid');
    assert.equal(gData.cols, 2);
    assert.equal(gData.rows, 2);
    assert.equal(gData.width, 40 + 40 + 5 * 3);
    assert.equal(gData.height, 30 + 30 + 5 * 3);
  });

  it('img convert converts PNG to JPG, JFIF, ICO, and supports batch directory mode', async () => {
    const dir = await makeTempDir();
    const src = path.join(dir, 'icon.png');
    await createSamplePng(src, [14, 165, 233], 64, 64);

    const jpgOut = path.join(dir, 'out.jpg');
    const jpgRes = await runCli(['img', 'convert', src, '--to', 'jpg', '--bg', '#ffffff', '-q', '85', '-o', jpgOut, '--json']);
    assert.equal(jpgRes.code, 0, jpgRes.stderr);
    assert.equal((await sharp(jpgOut).metadata()).format, 'jpeg');

    const jfifOut = path.join(dir, 'out.jfif');
    const jfifRes = await runCli(['img', 'convert', src, '--to', 'jfif', '-o', jfifOut, '--json']);
    assert.equal(jfifRes.code, 0, jfifRes.stderr);
    assert.equal((await sharp(jfifOut).metadata()).format, 'jpeg');

    const icoOut = path.join(dir, 'out.ico');
    const icoRes = await runCli(['img', 'convert', src, '--to', 'ico', '--sizes', '16,32', '-o', icoOut, '--json']);
    assert.equal(icoRes.code, 0, icoRes.stderr);
    const icoBuf = await fs.readFile(icoOut);
    assert.equal(icoBuf.readUInt16LE(2), 1);
    assert.equal(icoBuf.readUInt16LE(4), 2);

    const batchDir = path.join(dir, 'batch');
    const batchOut = path.join(dir, 'batch-out');
    await fs.mkdir(batchDir, { recursive: true });
    await createSamplePng(path.join(batchDir, 'a.png'), [10, 20, 30], 32, 32);
    await createSamplePng(path.join(batchDir, 'b.png'), [40, 50, 60], 32, 32);

    const batchRes = await runCli(['img', 'convert', batchDir, '--to', 'webp', '-o', batchOut, '--json']);
    assert.equal(batchRes.code, 0, batchRes.stderr);
    const batchData = JSON.parse(batchRes.stdout).data;
    assert.equal(batchData.count, 2);
    assert.equal((await sharp(path.join(batchOut, 'a.webp')).metadata()).format, 'webp');
  });

  // Stored 60x40 with orientation 6, so viewers show it 40x60 with the blue strip on the right.
  async function createRotatedPhoto(filePath: string): Promise<void> {
    await sharp({ create: { width: 60, height: 40, channels: 3, background: '#ff0000' } })
      .composite([
        {
          input: { create: { width: 60, height: 10, channels: 3, background: '#0000ff' } },
          left: 0,
          top: 0,
        },
      ])
      .jpeg({ quality: 95 })
      .withMetadata({ orientation: 6 })
      .toFile(filePath);
  }

  async function assertUpright(filePath: string): Promise<void> {
    const { data, info } = await sharp(filePath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [40, 60], filePath);
    const right = (30 * info.width + 36) * info.channels;
    const left = (30 * info.width + 4) * info.channels;
    assert.ok(data[right + 2] > 200 && data[right] < 60, `right side should be blue: ${filePath}`);
    assert.ok(data[left] > 200 && data[left + 2] < 60, `left side should be red: ${filePath}`);
    assert.ok([undefined, 1].includes((await sharp(filePath).metadata()).orientation), filePath);
  }

  it('image outputs keep phone photos upright (EXIF orientation)', async () => {
    const dir = await makeTempDir();
    const photo = path.join(dir, 'photo.jpg');
    await createRotatedPhoto(photo);

    const runs: [string, string[]][] = [
      ['c.webp', ['img', 'compress', photo]],
      ['c.avif', ['img', 'compress', photo, '-f', 'avif']],
      ['c.jpg', ['img', 'compress', photo, '-f', 'original']],
      ['v.png', ['img', 'convert', photo, '--to', 'png']],
      ['t.jpg', ['img', 'transform', photo]],
      ['k.jpg', ['img', 'transform', photo, '--keep-metadata']],
    ];
    await Promise.all(
      runs.map(async ([name, args]) => {
        const out = path.join(dir, name);
        const res = await runCli([...args, '-o', out, '--json']);
        assert.equal(res.code, 0, res.stdout + res.stderr);
        await assertUpright(out);
      })
    );

    // Crop coordinates refer to the image as displayed, which is also the size inspect reports.
    const inspected = JSON.parse((await runCli(['img', 'inspect', photo, '--json'])).stdout).data;
    assert.deepEqual([inspected.width, inspected.height, inspected.orientation], [40, 60, 6]);
    const crop = path.join(dir, 'crop.png');
    const cropRes = await runCli(['img', 'transform', photo, '--crop', '32,0,8,60', '-f', 'png', '-o', crop, '--json']);
    assert.equal(cropRes.code, 0, cropRes.stdout);
    const { data, info } = await sharp(crop).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [8, 60]);
    assert.ok(data[2] > 200 && data[0] < 60);

    const sheet = path.join(dir, 'sheet.png');
    const stitchRes = await runCli(['img', 'stitch', photo, photo, '--cols', '2', '--gap', '0', '-o', sheet, '--json']);
    assert.equal(stitchRes.code, 0, stitchRes.stdout);
    const sheetMeta = await sharp(sheet).metadata();
    assert.deepEqual([sheetMeta.width, sheetMeta.height], [80, 60]);

    const diffRes = await runCli(['img', 'diff', photo, path.join(dir, 'v.png'), '-o', path.join(dir, 'd.png'), '--json']);
    assert.equal(diffRes.code, 0, diffRes.stdout);
    assert.equal(JSON.parse(diffRes.stdout).data.mismatchPixels, 0);
  });

  it('batch compress and convert never let one input replace another', async () => {
    const dir = await makeTempDir();
    const src = path.join(dir, 'src');
    await fs.mkdir(src);
    await createSamplePng(path.join(src, 'a.png'), [255, 0, 0]);
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#0000ff' } })
      .jpeg()
      .toFile(path.join(src, 'A.jpg'));

    for (const args of [
      ['img', 'compress', src],
      ['img', 'convert', src, '--to', 'webp'],
    ]) {
      const out = path.join(dir, args[1]);
      const res = await runCli([...args, '-o', out, '--json']);
      assert.equal(res.code, 0, res.stdout);
      const files = JSON.parse(res.stdout).data.files as { input: string; output: string }[];
      assert.equal(files.length, 2);
      assert.equal((await fs.readdir(out)).length, 2, 'every reported file must exist on disk');
      for (const f of files) {
        const { dominant } = await sharp(f.output).stats();
        assert.equal(dominant.r > dominant.b, f.input.endsWith('.png'), `${f.input} -> ${f.output}`);
      }

      // Same names again on a rerun, so -o stays predictable instead of piling up copies.
      const again = await runCli([...args, '-o', out, '--json']);
      assert.equal(again.code, 0, again.stdout);
      assert.equal((await fs.readdir(out)).length, 2);
    }
  });

  it('batch output into the source folder leaves the originals untouched', async () => {
    const dir = await makeTempDir();
    await createSamplePng(path.join(dir, 'a.png'), [255, 0, 0]);
    const original = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#0000ff' } })
      .webp()
      .toBuffer();
    await fs.writeFile(path.join(dir, 'a.webp'), original);

    for (const args of [
      ['img', 'convert', dir, '--to', 'webp'],
      ['img', 'compress', dir],
    ]) {
      const res = await runCli([...args, '-o', dir, '--json']);
      assert.equal(res.code, 0, res.stdout);
      assert.deepEqual(JSON.parse(res.stdout).data.failed ?? [], []);
      assert.ok(original.equals(await fs.readFile(path.join(dir, 'a.webp'))), args.join(' '));
    }
  });
});
