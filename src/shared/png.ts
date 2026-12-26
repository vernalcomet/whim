import { open } from 'node:fs/promises';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_HEADER_BYTES = 33;

export interface PngHeader {
  width: number;
  height: number;
  colorType: number;
  hasAlpha: boolean;
}

function parseIhdr(data: Buffer): Omit<PngHeader, 'hasAlpha'> {
  if (data.byteLength < PNG_HEADER_BYTES || !data.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Captured file is not a valid PNG.');
  }
  if (data.readUInt32BE(8) !== 13 || data.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('PNG does not contain an IHDR header.');
  }
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  if (width === 0 || height === 0) {
    throw new Error('PNG dimensions must be positive.');
  }
  const colorType = data[25];
  if (![0, 2, 3, 4, 6].includes(colorType)) {
    throw new Error(`Unsupported PNG color type: ${colorType}.`);
  }
  return { width, height, colorType };
}

function paletteHasTransparency(data: Buffer): boolean {
  let offset = PNG_HEADER_BYTES;
  while (offset + 8 <= data.byteLength) {
    const length = data.readUInt32BE(offset);
    const type = data.toString('ascii', offset + 4, offset + 8);
    if (type === 'tRNS') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    const next = offset + 12 + length;
    if (next <= offset || next > data.byteLength) return false;
    offset = next;
  }
  return false;
}

/** Read the IHDR fields without trusting a file extension or decoding pixels. */
export function readPngHeader(data: Buffer): PngHeader {
  const { width, height, colorType } = parseIhdr(data);
  const hasAlpha =
    colorType === 4 || colorType === 6 || (colorType === 3 && paletteHasTransparency(data));
  return { width, height, colorType, hasAlpha };
}

/** Read only the PNG header (and chunk headers for palette PNGs) from disk. */
export async function readPngHeaderFromFile(path: string): Promise<PngHeader> {
  const handle = await open(path, 'r');
  try {
    const headerBuffer = Buffer.alloc(PNG_HEADER_BYTES);
    const { bytesRead } = await handle.read(headerBuffer, 0, PNG_HEADER_BYTES, 0);
    const { width, height, colorType } = parseIhdr(headerBuffer.subarray(0, bytesRead));
    if (colorType !== 3) {
      return { width, height, colorType, hasAlpha: colorType === 4 || colorType === 6 };
    }
    const chunkHeader = Buffer.alloc(8);
    let offset = PNG_HEADER_BYTES;
    while (true) {
      const read = await handle.read(chunkHeader, 0, 8, offset);
      if (read.bytesRead < 8) return { width, height, colorType, hasAlpha: false };
      const length = chunkHeader.readUInt32BE(0);
      const type = chunkHeader.toString('ascii', 4, 8);
      if (type === 'tRNS') return { width, height, colorType, hasAlpha: true };
      if (type === 'IDAT' || type === 'IEND') return { width, height, colorType, hasAlpha: false };
      const next = offset + 12 + length;
      if (!Number.isSafeInteger(next) || next <= offset) {
        return { width, height, colorType, hasAlpha: false };
      }
      offset = next;
    }
  } finally {
    await handle.close();
  }
}
