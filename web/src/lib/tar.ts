/**
 * Browser-safe POSIX ustar TAR packer & unpacker (no Node Buffer/path).
 */
export interface TarEntry {
  name: string;
  data: Uint8Array;
  isDir?: boolean;
  mode?: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function sanitizeArchiveEntryName(entryName: string): string {
  if (!entryName || entryName.includes('\0')) {
    throw new Error(`Unsafe archive entry name: "${entryName}"`);
  }
  const normalized = entryName.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter((p) => p && p !== '.');
  const safe: string[] = [];
  for (const part of parts) {
    if (part === '..') {
      throw new Error(`Path traversal rejected: "${entryName}"`);
    }
    safe.push(part);
  }
  return safe.join('/');
}

function writeOctal(buf: Uint8Array, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, '0');
  const bytes = encoder.encode(str);
  buf.set(bytes.subarray(0, length - 1), offset);
  buf[offset + length - 1] = 0;
}

function buildHeaderBlock(name: string, size: number, mode: number, typeFlag: string): Uint8Array {
  const header = new Uint8Array(512);
  const nameBytes = encoder.encode(name);
  if (nameBytes.length <= 100) {
    header.set(nameBytes, 0);
  } else {
    const slashIdx = name.lastIndexOf('/', 155);
    if (slashIdx > 0 && name.length - slashIdx - 1 <= 100) {
      header.set(encoder.encode(name.slice(0, slashIdx)), 345);
      header.set(encoder.encode(name.slice(slashIdx + 1)), 0);
    } else {
      header.set(nameBytes.subarray(0, 100), 0);
    }
  }

  writeOctal(header, 100, 8, mode);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, Math.floor(Date.now() / 1000));

  for (let i = 148; i < 156; i++) header[i] = 32; // spaces
  header[156] = typeFlag.charCodeAt(0);
  header.set(encoder.encode('ustar\0'), 257);
  header.set(encoder.encode('00'), 263);

  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += header[i];
  const chkStr = checksum.toString(8).padStart(6, '0');
  header.set(encoder.encode(chkStr), 148);
  header[154] = 0;
  header[155] = 32;

  return header;
}

export function packTarBrowser(entries: TarEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBytes = encoder.encode(cleanName);
    if (nameBytes.length > 100) {
      const recordBody = `path=${cleanName}\n`;
      let totalBytesLen = encoder.encode(recordBody).length + 2;
      while (encoder.encode(`${totalBytesLen} `).length + encoder.encode(recordBody).length !== totalBytesLen) {
        totalBytesLen = encoder.encode(`${totalBytesLen} `).length + encoder.encode(recordBody).length;
      }
      const paxPayload = encoder.encode(`${totalBytesLen} ${recordBody}`);
      const paxHeader = buildHeaderBlock(`PaxHeaders.0/${cleanName.slice(0, 60)}`, paxPayload.length, 0o644, 'x');
      chunks.push(paxHeader, paxPayload);
      const paxPad = (512 - (paxPayload.length % 512)) % 512;
      if (paxPad > 0) chunks.push(new Uint8Array(paxPad));
    }

    const typeFlag = entry.isDir ? '5' : '0';
    const mode = entry.mode ?? (entry.isDir ? 0o755 : 0o644);
    const data = entry.isDir ? new Uint8Array(0) : entry.data;
    const header = buildHeaderBlock(cleanName, data.length, mode, typeFlag);
    chunks.push(header);
    if (data.length > 0) {
      chunks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad > 0) chunks.push(new Uint8Array(pad));
    }
  }

  chunks.push(new Uint8Array(1024));
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function readAscii(buf: Uint8Array, start: number, end: number): string {
  const slice = buf.subarray(start, end);
  const nullIdx = slice.indexOf(0);
  return decoder.decode(nullIdx >= 0 ? slice.subarray(0, nullIdx) : slice);
}

export function unpackTarBrowser(bytes: Uint8Array, maxEntries = 10_000): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let paxPath: string | undefined;

  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const namePart = readAscii(header, 0, 100);
    const prefixPart = readAscii(header, 345, 500);
    const fullName = prefixPart ? `${prefixPart}/${namePart}` : namePart;

    const sizeOct = readAscii(header, 124, 136).trim().replace(/\0/g, '');
    const size = parseInt(sizeOct || '0', 8) || 0;
    const modeOct = readAscii(header, 100, 108).trim().replace(/\0/g, '');
    const mode = parseInt(modeOct || '644', 8) || 0o644;
    const typeFlag = String.fromCharCode(header[156] || 48);

    offset += 512;
    const data = bytes.slice(offset, offset + size);
    const padded = Math.ceil(size / 512) * 512;
    offset += padded;

    if (typeFlag === 'x' || typeFlag === 'g') {
      const paxStr = decoder.decode(data);
      const match = /\d+ path=(.+)\n/.exec(paxStr);
      if (match) paxPath = match[1];
      continue;
    }

    const effectiveName = paxPath ?? fullName;
    paxPath = undefined;

    if (entries.length >= maxEntries) {
      throw new Error(`Archive entry count exceeded limit (${maxEntries}).`);
    }

    entries.push({
      name: effectiveName,
      data,
      isDir: typeFlag === '5' || effectiveName.endsWith('/'),
      mode,
    });
  }

  return entries;
}
