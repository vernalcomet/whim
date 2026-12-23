import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertOutputWritable,
  createOutputLayout,
  OutputExistsError,
  sequenceFilePath,
} from '../src/electron/output.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

describe('output layout', () => {
  it('uses original frame numbers for multi-frame PNG sequences', () => {
    const layout = createOutputLayout('/tmp/out', 'frames', 'png', 30, 32);
    expect(layout.kind).toBe('sequence');
    expect(sequenceFilePath(layout, 30)).toBe(join('/tmp/out', 'frames', '0030.png'));
    expect(sequenceFilePath(layout, 32)).toBe(join('/tmp/out', 'frames', '0032.png'));
  });

  it('uses a single file for one PNG frame and video formats', () => {
    expect(createOutputLayout('/tmp/out', 'one', 'alpha-png', 30, 30)).toMatchObject({
      kind: 'file',
      path: '/tmp/out/one.png',
    });
    expect(createOutputLayout('/tmp/out', 'movie', 'mp4', 0, 10)).toMatchObject({
      kind: 'file',
      path: '/tmp/out/movie.mp4',
    });
  });

  it('requires overwrite for an existing output', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'whim-output-'));
    cleanups.push(() => rm(cwd, { recursive: true, force: true }));
    const layout = createOutputLayout(cwd, 'movie', 'mp4', 0, 1);
    await writeFile(layout.path, 'old');
    await expect(assertOutputWritable(layout, false)).rejects.toBeInstanceOf(OutputExistsError);
    await expect(assertOutputWritable(layout, true)).resolves.toBeUndefined();
  });
});
