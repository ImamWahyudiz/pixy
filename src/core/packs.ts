import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';
import { ExitCode, PixyError } from './errors.js';
import { ToolContext } from './types.js';
import { assertSafeExtractPath } from '../lib/tar.js';

const execFileAsync = promisify(execFile);

export type PackName = 'pdf-render' | 'video' | 'ocr' | 'diagram-full';

export interface PackSpec {
  name: PackName;
  version: string;
  description: string;
  license: string;
  kind: 'npm' | 'ffmpeg-binary' | 'npm+tessdata';
  packages?: string[];
  entryCheck: string;
}

export interface PackManifest {
  name: PackName;
  version: string;
  installedAt: string;
  files: Record<string, string>; // relPath -> sha256 hex
}

const FFMPEG_EXE = process.platform === 'win32' ? 'bin/ffmpeg.exe' : 'bin/ffmpeg';

export const PACK_SPECS: Record<PackName, PackSpec> = {
  'pdf-render': {
    name: 'pdf-render',
    version: '3.0.1',
    description: 'PDFium WASM renderer for doc.pdf-render (render PDF pages to PNG/WebP)',
    license: 'MIT / Apache-2.0 / BSD-3-Clause',
    kind: 'npm',
    packages: ['@hyzyla/pdfium@3.0.1'],
    entryCheck: 'node_modules/@hyzyla/pdfium/package.json',
  },
  video: {
    name: 'video',
    version: '7.1',
    description: 'FFmpeg & FFprobe external binary pack for media.video (probe, contact-sheet, trim, GIF/WebP)',
    license: 'LGPL-2.1+ (external binary)',
    kind: 'ffmpeg-binary',
    entryCheck: FFMPEG_EXE,
  },
  ocr: {
    name: 'ocr',
    version: '7.0.0',
    description: 'Tesseract.js WASM + tessdata_fast offline OCR pack for media.ocr',
    license: 'Apache-2.0',
    kind: 'npm+tessdata',
    packages: ['tesseract.js@7.0.0'],
    entryCheck: 'node_modules/tesseract.js/package.json',
  },
  'diagram-full': {
    name: 'diagram-full',
    version: '12.4.1',
    description: 'Full Mermaid renderer via puppeteer-core + system Chrome/Edge for gantt/pie/mindmap/gitGraph',
    license: 'Apache-2.0 / MIT',
    kind: 'npm',
    packages: ['puppeteer-core@26.1.0', 'mermaid@12.4.1'],
    entryCheck: 'node_modules/mermaid/package.json',
  },
};

function pickExportTarget(entry: unknown): string | null {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    const obj = entry as Record<string, unknown>;
    for (const key of ['import', 'node', 'default', 'require']) {
      if (key in obj) {
        const picked = pickExportTarget(obj[key]);
        if (picked) return picked;
      }
    }
  }
  return null;
}

export function resolvePackPackageEntry(packDir: string, pkgName: string): string {
  const pkgRoot = path.join(packDir, 'node_modules', ...pkgName.split('/'));
  const pkgJsonPath = path.join(pkgRoot, 'package.json');
  try {
    const pkg = JSON.parse(fsSync.readFileSync(pkgJsonPath, 'utf8')) as {
      exports?: unknown;
      module?: string;
      main?: string;
    };
    if (pkg.exports) {
      const rootExport =
        typeof pkg.exports === 'string'
          ? pkg.exports
          : typeof pkg.exports === 'object' && '.' in (pkg.exports as Record<string, unknown>)
            ? pickExportTarget((pkg.exports as Record<string, unknown>)['.'])
            : pickExportTarget(pkg.exports);
      if (rootExport) {
        return path.resolve(pkgRoot, rootExport);
      }
    }
    if (typeof pkg.module === 'string') {
      return path.resolve(pkgRoot, pkg.module);
    }
    if (typeof pkg.main === 'string') {
      return path.resolve(pkgRoot, pkg.main);
    }
  } catch {
    // Fallback to Node CJS resolver below
  }
  const req = createRequire(path.join(packDir, 'package.json'));
  return req.resolve(pkgName);
}

function stripPackageVersion(spec: string): string {
  if (spec.startsWith('@')) {
    const slash = spec.indexOf('/');
    const at = slash !== -1 ? spec.indexOf('@', slash + 1) : -1;
    return at !== -1 ? spec.slice(0, at) : spec;
  }
  const at = spec.indexOf('@');
  return at !== -1 ? spec.slice(0, at) : spec;
}

async function hashPackageFiles(
  packDir: string,
  pkgName: string,
  trackedFiles: Record<string, string>
): Promise<void> {
  const pkgRoot = path.join(packDir, 'node_modules', ...pkgName.split('/'));
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && /\.(?:js|cjs|mjs|wasm)$|^package\.json$/i.test(entry.name)) {
        const rel = path.relative(packDir, full).replace(/\\/g, '/');
        trackedFiles[rel] = await sha256File(full);
      }
    }
  };
  await walk(pkgRoot);
}

export function validateOcrLang(lang: string): string {
  const trimmed = lang.trim();
  if (!/^[a-zA-Z0-9_+-]{2,32}$/.test(trimmed) || trimmed.includes('..')) {
    throw new PixyError(`Invalid OCR language code "${lang}".`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
      hint: 'Use a valid Tesseract language code such as "eng" or "eng+ind".',
    });
  }
  return trimmed;
}

async function hashWasmFiles(packDir: string, trackedFiles: Record<string, string>): Promise<void> {
  const nmRoot = path.join(packDir, 'node_modules');
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && /\.wasm$/i.test(entry.name)) {
        const rel = path.relative(packDir, full).replace(/\\/g, '/');
        trackedFiles[rel] = await sha256File(full);
      }
    }
  };
  await walk(nmRoot);
}
export function getPacksRoot(): string {
  return process.env.PIXY_PACKS_DIR
    ? path.resolve(process.env.PIXY_PACKS_DIR)
    : path.join(os.homedir(), '.pixy', 'packs');
}

export function getPackSpec(name: string): PackSpec {
  if (!(name in PACK_SPECS)) {
    throw new PixyError(`Unknown pack "${name}".`, {
      code: 'UNKNOWN_PACK',
      exitCode: ExitCode.INPUT_ERROR,
      hint: `Available packs: ${Object.keys(PACK_SPECS).join(', ')}`,
    });
  }
  return PACK_SPECS[name as PackName];
}

export async function sha256File(filePath: string): Promise<string> {
  const buf = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function dirSizeBytes(dir: string): Promise<number> {
  let total = 0;
  try {
    const items = await fs.readdir(dir, { withFileTypes: true });
    for (const item of items) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) total += await dirSizeBytes(full);
      else if (item.isFile()) total += (await fs.stat(full)).size;
    }
  } catch {
    return 0;
  }
  return total;
}

export async function getInstalledPackDir(name: PackName): Promise<string | null> {
  const spec = PACK_SPECS[name];
  const packBase = path.join(getPacksRoot(), name);
  const pinnedDir = path.join(packBase, spec.version);
  if ((await pathExists(path.join(pinnedDir, spec.entryCheck))) && (await pathExists(path.join(pinnedDir, 'pack.manifest.json')))) {
    return pinnedDir;
  }
  try {
    const versions = await fs.readdir(packBase);
    for (const v of versions.sort().reverse()) {
      const candidate = path.join(packBase, v);
      if ((await pathExists(path.join(candidate, spec.entryCheck))) && (await pathExists(path.join(candidate, 'pack.manifest.json')))) {
        return candidate;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function listPacks() {
  const results = [];
  for (const spec of Object.values(PACK_SPECS)) {
    const dir = await getInstalledPackDir(spec.name);
    results.push({
      name: spec.name,
      version: spec.version,
      description: spec.description,
      license: spec.license,
      installed: dir !== null,
      path: dir,
      sizeBytes: dir ? await dirSizeBytes(dir) : 0,
    });
  }
  return results;
}

async function runNpmInstall(targetDir: string, packages: string[]): Promise<void> {
  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(
    path.join(targetDir, 'package.json'),
    JSON.stringify({ name: 'pixy-pack', private: true }, null, 2) + '\n',
    'utf8'
  );
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  await execFileAsync(
    npmCmd,
    ['install', '--no-audit', '--no-fund', '--omit=dev', ...packages],
    {
      cwd: targetDir,
      shell: process.platform === 'win32',
      env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: 'true' },
    }
  );
}

async function downloadBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'pixy-cli/2.0.0' },
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function installFfmpegPack(packDir: string, onProgress?: (msg: string) => void): Promise<Record<string, string>> {
  const binDir = path.join(packDir, 'bin');
  await fs.mkdir(binDir, { recursive: true });
  const filesMap: Record<string, string> = {};

  if (process.platform === 'win32' || process.platform === 'linux') {
    onProgress?.('Fetching latest BtbN FFmpeg release metadata...');
    const relRes = await fetch('https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest', {
      headers: { 'User-Agent': 'pixy-cli/2.0.0', Accept: 'application/vnd.github+json' },
    });
    if (!relRes.ok) {
      throw new PixyError(`Failed to fetch FFmpeg release metadata (HTTP ${relRes.status}).`, {
        code: 'PACK_DOWNLOAD_FAILED',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const rel = (await relRes.json()) as { assets: { name: string; browser_download_url: string }[] };
    const checksumAsset = rel.assets.find((a) => a.name === 'checksums.sha256');
    const targetSuffix =
      process.platform === 'win32'
        ? 'win64-lgpl.zip'
        : process.arch === 'arm64'
          ? 'linuxarm64-lgpl.tar.xz'
          : 'linux64-lgpl.tar.xz';

    const archiveAsset =
      rel.assets.find((a) => a.name.endsWith(targetSuffix) && !a.name.includes('shared')) ??
      rel.assets.find((a) => a.name.includes(targetSuffix.replace('.zip', '').replace('.tar.xz', '')));

    if (!archiveAsset) {
      throw new PixyError(`No matching FFmpeg binary asset for ${process.platform}/${process.arch}.`, {
        code: 'PACK_UNSUPPORTED_PLATFORM',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }

    let expectedSha256: string | null = null;
    if (checksumAsset) {
      const sumsText = (await downloadBuffer(checksumAsset.browser_download_url)).toString('utf8');
      for (const line of sumsText.split('\n')) {
        const m = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
        if (m && m[2].trim() === archiveAsset.name) {
          expectedSha256 = m[1].toLowerCase();
          break;
        }
      }
    }

    onProgress?.(`Downloading ${archiveAsset.name}...`);
    const archiveBuf = await downloadBuffer(archiveAsset.browser_download_url);
    const actualSha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');
    if (expectedSha256 && actualSha256 !== expectedSha256) {
      throw new PixyError(`SHA256 mismatch for ${archiveAsset.name}.`, {
        code: 'PACK_CHECKSUM_MISMATCH',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }

    onProgress?.('Extracting ffmpeg and ffprobe...');
    if (archiveAsset.name.endsWith('.zip')) {
      const unzipped = unzipSync(new Uint8Array(archiveBuf));
      for (const [entryName, data] of Object.entries(unzipped)) {
        const base = path.posix.basename(entryName.replace(/\\/g, '/'));
        if (base === 'ffmpeg.exe' || base === 'ffprobe.exe') {
          const dest = assertSafeExtractPath(binDir, base);
          await fs.writeFile(dest, Buffer.from(data));
          filesMap[`bin/${base}`] = await sha256File(dest);
        }
      }
    } else {
      const tmpArchive = path.join(packDir, archiveAsset.name);
      await fs.writeFile(tmpArchive, archiveBuf);
      try {
        const tmpExtract = path.join(packDir, '_extract');
        await fs.mkdir(tmpExtract, { recursive: true });
        await execFileAsync('tar', ['-xJf', tmpArchive, '-C', tmpExtract]);
        const findBin = async (dir: string) => {
          const items = await fs.readdir(dir, { withFileTypes: true });
          for (const item of items) {
            const full = path.join(dir, item.name);
            if (item.isDirectory()) await findBin(full);
            else if (item.name === 'ffmpeg' || item.name === 'ffprobe') {
              const dest = path.join(binDir, item.name);
              await fs.copyFile(full, dest);
              await fs.chmod(dest, 0o755);
              filesMap[`bin/${item.name}`] = await sha256File(dest);
            }
          }
        };
        await findBin(tmpExtract);
        await fs.rm(tmpExtract, { recursive: true, force: true });
      } finally {
        await fs.rm(tmpArchive, { force: true });
      }
    }
    return filesMap;
  }

  // macOS via Martin Riedl build server
  const macArch = process.arch === 'arm64' ? 'arm64' : 'amd64';
  for (const binName of ['ffmpeg', 'ffprobe']) {
    onProgress?.(`Downloading macOS ${macArch} ${binName}...`);
    const url = `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${macArch}/release/${binName}.zip`;
    const zipBuf = await downloadBuffer(url);
    try {
      const shaRes = await fetch(`${url}.sha256`, { headers: { 'User-Agent': 'pixy-cli/2.0.0' }, redirect: 'follow' });
      if (shaRes.ok) {
        const shaText = (await shaRes.text()).trim();
        const m = shaText.match(/^([0-9a-f]{64})\b/i);
        if (m) {
          const actual = crypto.createHash('sha256').update(zipBuf).digest('hex');
          if (actual !== m[1].toLowerCase()) {
            throw new PixyError(`SHA256 mismatch for macOS ${binName}.zip.`, {
              code: 'PACK_CHECKSUM_MISMATCH',
              exitCode: ExitCode.INPUT_ERROR,
            });
          }
        }
      }
    } catch (err) {
      if (err instanceof PixyError) throw err;
    }
    const unzipped = unzipSync(new Uint8Array(zipBuf));
    for (const [entryName, data] of Object.entries(unzipped)) {
      if (path.posix.basename(entryName) === binName) {
        const dest = assertSafeExtractPath(binDir, binName);
        await fs.writeFile(dest, Buffer.from(data));
        await fs.chmod(dest, 0o755);
        filesMap[`bin/${binName}`] = await sha256File(dest);
      }
    }
  }
  return filesMap;
}

export async function installPack(
  name: string,
  opts: { lang?: string } = {},
  onProgress?: (msg: string) => void
): Promise<{ name: PackName; version: string; path: string; filesCount: number }> {
  const spec = getPackSpec(name);
  const packDir = path.join(getPacksRoot(), spec.name, spec.version);
  await fs.mkdir(packDir, { recursive: true });

  const trackedFiles: Record<string, string> = {};
  const manifestPath = path.join(packDir, 'pack.manifest.json');
  if (spec.kind === 'npm+tessdata' && (await pathExists(manifestPath))) {
    try {
      const existing = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as PackManifest;
      for (const [k, v] of Object.entries(existing.files ?? {})) {
        if (k.startsWith('tessdata/') && (await pathExists(path.join(packDir, k)))) {
          trackedFiles[k] = v;
        }
      }
    } catch {
      // ignore corrupt previous manifest
    }
  }

  if (spec.kind === 'npm' || spec.kind === 'npm+tessdata') {
    onProgress?.(`Installing ${spec.packages?.join(', ')} into ${packDir}...`);
    await runNpmInstall(packDir, spec.packages ?? []);
    for (const pkgSpec of spec.packages ?? []) {
      await hashPackageFiles(packDir, stripPackageVersion(pkgSpec), trackedFiles);
    }
    await hashWasmFiles(packDir, trackedFiles);
    const entryFull = path.join(packDir, spec.entryCheck);
    if (await pathExists(entryFull)) {
      trackedFiles[spec.entryCheck] = await sha256File(entryFull);
    }

    if (spec.kind === 'npm+tessdata') {
      const lang = validateOcrLang(opts.lang ?? 'eng');
      const tessDir = path.join(packDir, 'tessdata');
      await fs.mkdir(tessDir, { recursive: true });
      const dataUrl = `https://github.com/tesseract-ocr/tessdata_fast/raw/main/${lang}.traineddata`;
      onProgress?.(`Downloading ${lang}.traineddata...`);
      const buf = await downloadBuffer(dataUrl);
      const langFile = path.join(tessDir, `${lang}.traineddata`);
      await fs.writeFile(langFile, buf);
      trackedFiles[`tessdata/${lang}.traineddata`] = await sha256File(langFile);
    }
  } else if (spec.kind === 'ffmpeg-binary') {
    const binHashes = await installFfmpegPack(packDir, onProgress);
    Object.assign(trackedFiles, binHashes);
  }

  const manifest: PackManifest = {
    name: spec.name,
    version: spec.version,
    installedAt: new Date().toISOString(),
    files: trackedFiles,
  };
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return {
    name: spec.name,
    version: spec.version,
    path: packDir,
    filesCount: Object.keys(trackedFiles).length,
  };
}

export async function verifyPack(name: string): Promise<{
  ok: boolean;
  name: PackName;
  version: string;
  checkedFiles: number;
  mismatched: string[];
}> {
  const spec = getPackSpec(name);
  const packDir = await getInstalledPackDir(spec.name);
  if (!packDir) {
    throw new PixyError(`Pack '${spec.name}' is not installed.`, {
      code: 'PACK_NOT_INSTALLED',
      exitCode: ExitCode.MISSING_PACK,
      hint: `Run: pixy pack install ${spec.name}`,
    });
  }

  const manifestPath = path.join(packDir, 'pack.manifest.json');
  if (!(await pathExists(manifestPath))) {
    throw new PixyError(`Pack '${spec.name}' is missing pack.manifest.json.`, {
      code: 'PACK_MANIFEST_MISSING',
      exitCode: ExitCode.INPUT_ERROR,
      hint: `Reinstall with: pixy pack install ${spec.name}`,
    });
  }

  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as PackManifest;
  const mismatched: string[] = [];
  const entries = Object.entries(manifest.files ?? {});

  for (const [relPath, expectedHash] of entries) {
    const full = path.join(packDir, relPath);
    if (!(await pathExists(full))) {
      mismatched.push(relPath);
      continue;
    }
    const actual = await sha256File(full);
    if (actual !== expectedHash) {
      mismatched.push(relPath);
    }
  }

  return {
    ok: mismatched.length === 0,
    name: spec.name,
    version: manifest.version,
    checkedFiles: entries.length,
    mismatched,
  };
}

export async function removePack(name: string): Promise<{ removed: boolean; path: string }> {
  const spec = getPackSpec(name);
  const packBase = path.join(getPacksRoot(), spec.name);
  const existed = await pathExists(packBase);
  if (existed) {
    await fs.rm(packBase, { recursive: true, force: true });
  }
  return { removed: existed, path: packBase };
}

export async function ensurePackInstalled(name: PackName, ctx: ToolContext): Promise<string> {
  const existing = await getInstalledPackDir(name);
  if (existing) return existing;

  if (ctx.autoInstall) {
    ctx.log(`Auto-installing missing pack '${name}'...`);
    const res = await installPack(name, {}, (msg) => ctx.log(msg));
    return res.path;
  }

  if (ctx.isTTY && !ctx.json) {
    const p = await import('@clack/prompts');
    const shouldInstall = await p.confirm({
      message: `Optional pack '${name}' is not installed. Install it now?`,
      initialValue: true,
    });
    if (!p.isCancel(shouldInstall) && shouldInstall) {
      const s = p.spinner();
      s.start(`Installing pack '${name}'...`);
      try {
        const res = await installPack(name, {}, (msg) => s.message(msg));
        s.stop(`Installed pack '${name}' (${res.version}).`);
        return res.path;
      } catch (err) {
        s.stop(`Failed to install pack '${name}'.`);
        throw err;
      }
    }
  }

  throw new PixyError(`Pack '${name}' is not installed.`, {
    code: 'PACK_NOT_INSTALLED',
    exitCode: ExitCode.MISSING_PACK,
    hint: `Run: pixy pack install ${name}`,
  });
}

export async function findSystemBrowser(): Promise<string | null> {
  const envPath = process.env.PIXY_BROWSER_PATH || process.env.PUPPETEER_EXECUTABLE_PATH;
  if (envPath && (await pathExists(envPath))) return envPath;

  const candidates =
    process.platform === 'win32'
      ? [
          path.join(process.env['PROGRAMFILES'] ?? 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
          path.join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
          path.join(process.env['PROGRAMFILES'] ?? 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
          path.join(process.env['LOCALAPPDATA'] ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/usr/bin/microsoft-edge',
          ];

  for (const candidate of candidates) {
    if (candidate && (await pathExists(candidate))) return candidate;
  }
  return null;
}
