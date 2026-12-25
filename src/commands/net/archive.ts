import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { unzipSync, zipSync } from 'fflate';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { assertWritable } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { ArchiveEntry, assertSafeExtractPath, packTar, unpackTar } from '../../lib/tar.js';

async function collectFilesRecursive(dirPath: string, rootDir = dirPath): Promise<{ relPath: string; absPath: string }[]> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const results: { relPath: string; absPath: string }[] = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const absPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFilesRecursive(absPath, rootDir)));
    } else if (entry.isFile()) {
      const relPath = path.relative(rootDir, absPath).replace(/\\/g, '/');
      results.push({ relPath, absPath });
    }
  }
  return results;
}

function detectArchiveKind(archivePath: string): 'zip' | 'targz' {
  const lower = archivePath.toLowerCase();
  if (lower.endsWith('.zip')) return 'zip';
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'targz';
  throw new PixyError(`Unsupported archive extension: ${archivePath}`, {
    code: 'UNSUPPORTED_FORMAT',
    exitCode: ExitCode.INPUT_ERROR,
    hint: 'Supported archive formats: .zip, .tar.gz, .tgz',
  });
}

async function collectEntriesForCreate(sourcePath: string, archivePath: string): Promise<ArchiveEntry[]> {
  const stat = await fs.stat(sourcePath);
  if (stat.isFile()) {
    return [{ name: path.basename(sourcePath), data: await fs.readFile(sourcePath) }];
  }
  // An archive written inside its own source folder must not contain an older copy of itself.
  const files = (await collectFilesRecursive(sourcePath)).filter((f) => path.resolve(f.absPath) !== archivePath);
  const result: ArchiveEntry[] = [];
  for (const f of files) {
    result.push({ name: f.relPath, data: await fs.readFile(f.absPath) });
  }
  return result;
}

export const handler: ToolHandler = async (args, ctx) => {
  const action = String(args.action ?? '').trim().toLowerCase();
  const rawArchive = String(args.archivePath ?? '').trim();
  if (!action || !rawArchive) {
    throw new PixyError('Missing required arguments: <action> and <archivePath>', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const archivePath = path.resolve(cleanPath(rawArchive));
  const kind = detectArchiveKind(archivePath);
  const maxBytes = args.maxBytes !== undefined ? Number(args.maxBytes) : 500 * 1024 * 1024;

  if (action === 'create') {
    const rawTarget = String(args.targetPath ?? '').trim();
    if (!rawTarget) {
      throw new PixyError('create requires <targetPath> (file or directory to archive).', {
        code: 'MISSING_ARGUMENT',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const targetPath = path.resolve(cleanPath(rawTarget));
    await assertWritable(archivePath, ctx.noClobber);
    const entries = await collectEntriesForCreate(targetPath, archivePath);
    await fs.mkdir(path.dirname(archivePath), { recursive: true });

    let outBuf: Buffer;
    if (kind === 'zip') {
      const filesMap: Record<string, Uint8Array> = {};
      for (const e of entries) {
        filesMap[e.name] = new Uint8Array(e.data);
      }
      outBuf = Buffer.from(zipSync(filesMap, { level: 6 }));
    } else {
      const tarBuf = packTar(entries);
      outBuf = zlib.gzipSync(tarBuf, { level: 6 });
    }

    await fs.writeFile(archivePath, outBuf);
    return {
      data: {
        action: 'create',
        archive: archivePath,
        kind,
        entryCount: entries.length,
        sizeBytes: outBuf.length,
      },
      text: `Created ${kind} archive: ${archivePath} (${entries.length} files, ${outBuf.length} bytes)`,
    };
  }

  if (action === 'list' || action === 'extract') {
    const rawBuf = await fs.readFile(archivePath);
    let entries: ArchiveEntry[];

    if (kind === 'zip') {
      let seenEntries = 0;
      let declaredBytes = 0;
      const unzipped = unzipSync(new Uint8Array(rawBuf), {
        filter(file) {
          seenEntries++;
          declaredBytes += file.originalSize ?? 0;
          if (seenEntries > 10_000 || declaredBytes > maxBytes) {
            throw new PixyError('Archive exceeds safety limits (too many entries or bytes).', {
              code: 'ARCHIVE_LIMIT_EXCEEDED',
              exitCode: ExitCode.INPUT_ERROR,
            });
          }
          return true;
        },
      });
      entries = [];
      let totalSize = 0;
      for (const [name, data] of Object.entries(unzipped)) {
        totalSize += data.byteLength;
        if (totalSize > maxBytes || entries.length > 10_000) {
          throw new PixyError('Archive exceeds safety limits (too many entries or bytes).', {
            code: 'ARCHIVE_LIMIT_EXCEEDED',
            exitCode: ExitCode.INPUT_ERROR,
          });
        }
        entries.push({
          name,
          data: Buffer.from(data),
          isDir: name.endsWith('/'),
        });
      }
    } else {
      let tarBuf: Buffer;
      try {
        tarBuf = zlib.gunzipSync(rawBuf, { maxOutputLength: maxBytes });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (err instanceof RangeError || code === 'ERR_BUFFER_TOO_LARGE') {
          throw new PixyError('Archive exceeds safety limits (too many entries or bytes).', {
            code: 'ARCHIVE_LIMIT_EXCEEDED',
            exitCode: ExitCode.INPUT_ERROR,
          });
        }
        throw err;
      }
      entries = unpackTar(tarBuf, 10_000, maxBytes);
    }

    if (action === 'list') {
      const listed = entries.map((e) => ({ name: e.name, sizeBytes: e.data.length, isDir: Boolean(e.isDir) }));
      return {
        data: { action: 'list', archive: archivePath, kind, count: listed.length, entries: listed },
        text: [
          `Archive: ${archivePath} (${listed.length} entries)`,
          ...listed.map((e) => `  ${String(e.sizeBytes).padStart(9)}  ${e.name}`),
        ].join('\n'),
      };
    }

    // extract
    const rawDest =
      typeof args.output === 'string'
        ? cleanPath(args.output).trim()
        : typeof args.targetPath === 'string'
          ? cleanPath(args.targetPath).trim()
          : process.cwd();
    if (rawDest === '-') {
      throw new PixyError('Stdout ("-") is not supported for directory outputs. Provide a directory path.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const destRoot = path.resolve(rawDest);
    await fs.mkdir(destRoot, { recursive: true });

    // Validate ALL paths before writing anything
    const plan: { target: string; entry: ArchiveEntry }[] = [];
    for (const entry of entries) {
      const target = assertSafeExtractPath(destRoot, entry.name);
      if (!entry.isDir) await assertWritable(target, ctx.noClobber);
      plan.push({ target, entry });
    }

    let extractedCount = 0;
    for (const { target, entry } of plan) {
      if (entry.isDir) {
        await fs.mkdir(target, { recursive: true });
      } else {
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, entry.data);
        if (process.platform !== 'win32' && entry.mode) {
          await fs.chmod(target, entry.mode & 0o777);
        }
        extractedCount++;
      }
    }

    return {
      data: {
        action: 'extract',
        archive: archivePath,
        destination: destRoot,
        extractedFiles: extractedCount,
      },
      text: `Extracted ${extractedCount} file(s) from ${archivePath} -> ${destRoot}`,
    };
  }

  throw new PixyError(`Unknown archive action "${action}". Expected: list, create, or extract.`, {
    code: 'INVALID_OPTION',
    exitCode: ExitCode.INPUT_ERROR,
  });
};
