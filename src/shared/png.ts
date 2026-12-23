const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export interface PngHeader {
  width: number;
  height: number;
  colorType: number;
  hasAlpha: boolean;
}

/** Read the IHDR fields without trusting a file extension or decoding pixels. */
export function readPngHeader(data: Buffer): PngHeader {
  if (data.byteLength < 33 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) {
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
  return {
    width,
    height,
    colorType,
    hasAlpha: colorType === 4 || colorType === 6 || colorType === 3,
  };
}
