import path from 'node:path';
import { ExitCode, PixyError } from '../core/errors.js';

export interface ArchiveEntry {
  name: string;
  data: Buffer;
  isDir?: boolean;
  mode?: number;
}

export function assertSafeExtractPath(destRoot: string, entryName: string): string {
  if (!entryName || entryName.includes('\0')) {
    throw new PixyError(`Unsafe archive entry name: "${entryName}"`, {
      code: 'UNSAFE_ARCHIVE_PATH',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.startsWith('//')) {
    throw new PixyError(`Absolute or drive-rooted archive entry rejected: "${entryName}"`, {
      code: 'UNSAFE_ARCHIVE_PATH',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const rootResolved = path.resolve(destRoot);
  const targetResolved = path.resolve(rootResolved, normalized);

  const isCaseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  const rootCmp = isCaseInsensitive ? rootResolved.toLowerCase() : rootResolved;
  const targetCmp = isCaseInsensitive ? targetResolved.toLowerCase() : targetResolved;

  const rootPrefix = rootCmp.endsWith(path.sep) ? rootCmp : rootCmp + path.sep;
  if (targetCmp !== rootCmp && !targetCmp.startsWith(rootPrefix)) {
    throw new PixyError(`Zip-slip path traversal rejected: "${entryName}"`, {
      code: 'UNSAFE_ARCHIVE_PATH',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  return targetResolved;
}

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, '0');
  buf.write(str, offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function buildHeaderBlock(name: string, size: number, mode: number, typeFlag: string): Buffer {
  const header = Buffer.alloc(512, 0);
  const nameBytes = Buffer.from(name, 'utf8');
  if (nameBytes.length <= 100) {
    nameBytes.copy(header, 0);
  } else {
    // Split into prefix (155) + name (100) if possible
    const slashIdx = name.lastIndexOf('/', 155);
    if (slashIdx > 0 && name.length - slashIdx - 1 <= 100) {
      Buffer.from(name.slice(0, slashIdx), 'utf8').copy(header, 345);
      Buffer.from(name.slice(slashIdx + 1), 'utf8').copy(header, 0);
    } else {
      nameBytes.subarray(0, 100).copy(header, 0);
    }
  }

  writeOctal(header, 100, 8, mode);
  writeOctal(header, 108, 8, 0); // uid
  writeOctal(header, 116, 8, 0); // gid
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, Math.floor(Date.now() / 1000));
  header.fill(0x20, 148, 156); // chksum placeholder
  header.write(typeFlag, 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');

  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i];
  const chksumStr = sum.toString(8).padStart(6, '0') + '\0 ';
  header.write(chksumStr, 148, 8, 'ascii');
  return header;
}

export function packTar(entries: ArchiveEntry[]): Buffer {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBytes = Buffer.from(cleanName, 'utf8');

    if (nameBytes.length > 100) {
      // Emit PAX extended header ('x') for long path using UTF-8 byte length
      const recordBody = `path=${cleanName}\n`;
      const recordBytes = Buffer.byteLength(recordBody, 'utf8');
      let totalBytesLen = recordBytes + 3;
      while (Buffer.byteLength(`${totalBytesLen} `, 'utf8') + recordBytes !== totalBytesLen) {
        totalBytesLen = Buffer.byteLength(`${totalBytesLen} `, 'utf8') + recordBytes;
      }
      const paxPayload = Buffer.from(`${totalBytesLen} ${recordBody}`, 'utf8');
      chunks.push(buildHeaderBlock(`PaxHeader/${cleanName.slice(-80)}`, paxPayload.length, 0o644, 'x'));
      chunks.push(paxPayload);
      const paxPad = (512 - (paxPayload.length % 512)) % 512;
      if (paxPad > 0) chunks.push(Buffer.alloc(paxPad, 0));
    }

    const typeFlag = entry.isDir ? '5' : '0';
    const mode = entry.mode ?? (entry.isDir ? 0o755 : 0o644);
    const data = entry.isDir ? Buffer.alloc(0) : entry.data;
    chunks.push(buildHeaderBlock(cleanName, data.length, mode, typeFlag));
    if (data.length > 0) {
      chunks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
    }
  }
  chunks.push(Buffer.alloc(1024, 0)); // EOF 2 zero blocks
  return Buffer.concat(chunks);
}

function readAsciiZ(buf: Buffer, start: number, len: number): string {
  const slice = buf.subarray(start, start + len);
  const zeroIdx = slice.indexOf(0);
  return slice.subarray(0, zeroIdx === -1 ? len : zeroIdx).toString('utf8');
}

function parseOctal(buf: Buffer, start: number, len: number): number {
  const raw = readAsciiZ(buf, start, len).trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) {
    throw new PixyError(`Invalid TAR octal header field: "${raw}".`, {
      code: 'INVALID_ARCHIVE',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  return parseInt(raw, 8);
}

export function unpackTar(buf: Buffer, maxEntries = 10_000, maxBytes = 500 * 1024 * 1024): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  let offset = 0;
  let totalBytes = 0;
  let paxPath: string | null = null;
  let gnuLongName: string | null = null;

  while (offset + 512 <= buf.length) {
    const header = buf.subarray(offset, offset + 512);
    offset += 512;

    if (header.every((b) => b === 0)) {
      break;
    }

    const namePart = readAsciiZ(header, 0, 100);
    const prefixPart = readAsciiZ(header, 345, 155);
    const defaultName = prefixPart ? `${prefixPart}/${namePart}` : namePart;
    const mode = parseOctal(header, 100, 8);
    const size = parseOctal(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] || 0x30);

    if (offset + size > buf.length) {
      throw new PixyError('Truncated TAR archive.', {
        code: 'INVALID_ARCHIVE',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }

    const data = buf.subarray(offset, offset + size);
    const padded = Math.ceil(size / 512) * 512;
    offset += padded;

    if (typeFlag === 'x') {
      // Parse PAX key=value records
      const text = data.toString('utf8');
      for (const line of text.split('\n')) {
        const sp = line.indexOf(' ');
        if (sp !== -1) {
          const kv = line.slice(sp + 1);
          if (kv.startsWith('path=')) {
            paxPath = kv.slice(5);
          }
        }
      }
      continue;
    }

    if (typeFlag === 'L') {
      gnuLongName = data.toString('utf8').replace(/\0+$/, '');
      continue;
    }

    const entryName = paxPath ?? gnuLongName ?? defaultName;
    paxPath = null;
    gnuLongName = null;

    if (typeFlag === '1' || typeFlag === '2') {
      throw new PixyError(`Archive symlink/hardlink entry rejected: "${entryName}"`, {
        code: 'UNSAFE_ARCHIVE_PATH',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }

    if (typeFlag === 'g') continue; // PAX global header

    entries.push({
      name: entryName,
      data: Buffer.from(data),
      isDir: typeFlag === '5' || entryName.endsWith('/'),
      mode,
    });

    totalBytes += size;
    if (entries.length > maxEntries || totalBytes > maxBytes) {
      throw new PixyError('Archive exceeds safety limits (too many entries or bytes).', {
        code: 'ARCHIVE_LIMIT_EXCEEDED',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
  }

  return entries;
}
