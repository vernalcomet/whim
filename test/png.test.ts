import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readPngHeader, readPngHeaderFromFile } from '../src/shared/png.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

function makeChunk(type: string, data: Buffer = Buffer.alloc(0)): Buffer {
  const chunk = Buffer.alloc(12 + data.byteLength);
  chunk.writeUInt32BE(data.byteLength, 0);
  chunk.write(type, 4, 'ascii');
  data.copy(chunk, 8);
  return chunk;
}

function makePng(colorType: number, extraChunks: Buffer[] = []): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(16, 0);
  ihdrData.writeUInt32BE(9, 4);
  ihdrData[8] = 8;
  ihdrData[9] = colorType;
  return Buffer.concat([signature, makeChunk('IHDR', ihdrData), ...extraChunks]);
}

describe('PNG header parsing', () => {
  it('only marks palette PNGs as having alpha when a tRNS chunk precedes IDAT', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'whim-png-'));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const opaquePalette = makePng(3, [makeChunk('PLTE', Buffer.alloc(3)), makeChunk('IDAT')]);
    const alphaPalette = makePng(3, [
      makeChunk('PLTE', Buffer.alloc(3)),
      makeChunk('tRNS', Buffer.from([0])),
      makeChunk('IDAT'),
    ]);

    expect(readPngHeader(opaquePalette).hasAlpha).toBe(false);
    expect(readPngHeader(alphaPalette).hasAlpha).toBe(true);

    const opaquePath = join(dir, 'opaque.png');
    const alphaPath = join(dir, 'alpha.png');
    await writeFile(opaquePath, opaquePalette);
    await writeFile(alphaPath, alphaPalette);

    await expect(readPngHeaderFromFile(opaquePath)).resolves.toMatchObject({
      width: 16,
      height: 9,
      colorType: 3,
      hasAlpha: false,
    });
    await expect(readPngHeaderFromFile(alphaPath)).resolves.toMatchObject({
      width: 16,
      height: 9,
      colorType: 3,
      hasAlpha: true,
    });
  });

  it('detects RGB and RGBA alpha flags directly from IHDR', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'whim-png-'));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const rgbaPath = join(dir, 'rgba.png');
    await writeFile(rgbaPath, makePng(6));
    await expect(readPngHeaderFromFile(rgbaPath)).resolves.toMatchObject({ hasAlpha: true });
    expect(readPngHeader(makePng(2)).hasAlpha).toBe(false);
  });
});
