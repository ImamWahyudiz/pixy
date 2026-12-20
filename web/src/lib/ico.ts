/**
 * Zero-dependency browser PNG-in-ICO packer using Uint8Array + DataView.
 */
export interface IcoFrame {
  width: number;
  height: number;
  png: Uint8Array;
}

export function packIcoBrowser(frames: IcoFrame[]): Uint8Array {
  if (frames.length === 0) {
    throw new Error('packIcoBrowser requires at least one PNG frame.');
  }

  const headerSize = 6;
  const entrySize = 16;
  const directorySize = headerSize + entrySize * frames.length;
  const totalPayload = frames.reduce((sum, f) => sum + f.png.byteLength, 0);
  const out = new Uint8Array(directorySize + totalPayload);
  const view = new DataView(out.buffer);

  // ICONDIR (6 bytes)
  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type = 1 (ICO)
  view.setUint16(4, frames.length, true);

  let dataOffset = directorySize;
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const entryOffset = headerSize + i * entrySize;
    const w = frame.width >= 256 ? 0 : frame.width;
    const h = frame.height >= 256 ? 0 : frame.height;

    view.setUint8(entryOffset, w);
    view.setUint8(entryOffset + 1, h);
    view.setUint8(entryOffset + 2, 0);
    view.setUint8(entryOffset + 3, 0);
    view.setUint16(entryOffset + 4, 1, true);
    view.setUint16(entryOffset + 6, 32, true);
    view.setUint32(entryOffset + 8, frame.png.byteLength, true);
    view.setUint32(entryOffset + 12, dataOffset, true);

    out.set(frame.png, dataOffset);
    dataOffset += frame.png.byteLength;
  }

  return out;
}
