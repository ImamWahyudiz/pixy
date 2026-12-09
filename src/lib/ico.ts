/**
 * Zero-dependency binary PNG-in-ICO packer (Windows Vista+ / modern browsers).
 */

export interface IcoFrame {
  width: number;
  height: number;
  png: Buffer;
}

export function packIco(frames: IcoFrame[]): Buffer {
  if (frames.length === 0) {
    throw new Error('packIco requires at least one PNG frame.');
  }

  const headerSize = 6;
  const entrySize = 16;
  const directorySize = headerSize + entrySize * frames.length;
  const totalPayload = frames.reduce((sum, f) => sum + f.png.length, 0);
  const out = Buffer.allocUnsafe(directorySize + totalPayload);

  // ICONDIR (6 bytes)
  out.writeUInt16LE(0, 0); // reserved
  out.writeUInt16LE(1, 2); // type = 1 (ICO)
  out.writeUInt16LE(frames.length, 4);

  let dataOffset = directorySize;
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const entryOffset = headerSize + i * entrySize;
    const w = frame.width >= 256 ? 0 : frame.width;
    const h = frame.height >= 256 ? 0 : frame.height;

    out.writeUInt8(w, entryOffset);
    out.writeUInt8(h, entryOffset + 1);
    out.writeUInt8(0, entryOffset + 2); // color palette count
    out.writeUInt8(0, entryOffset + 3); // reserved
    out.writeUInt16LE(1, entryOffset + 4); // planes
    out.writeUInt16LE(32, entryOffset + 6); // bits per pixel
    out.writeUInt32LE(frame.png.length, entryOffset + 8);
    out.writeUInt32LE(dataOffset, entryOffset + 12);

    frame.png.copy(out, dataOffset);
    dataOffset += frame.png.length;
  }

  return out;
}
