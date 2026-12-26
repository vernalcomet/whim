import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertOutputWritable,
  commitOutput,
  createOutputLayout,
  createOutputStaging,
  discardOutputStaging,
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

  it('finalizes a staged file without replacing an existing output implicitly', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'whim-output-'));
    cleanups.push(() => rm(cwd, { recursive: true, force: true }));
    const layout = createOutputLayout(cwd, 'movie', 'mp4', 0, 1);
    const staging = await createOutputStaging(cwd, layout);
    try {
      await writeFile(staging.payloadPath, 'new');
      await expect(commitOutput(staging, false)).resolves.toBeUndefined();
      await expect(readFile(layout.path, 'utf8')).resolves.toBe('new');
    } finally {
      await discardOutputStaging(staging);
    }

    const second = await createOutputStaging(cwd, layout);
    try {
      await writeFile(second.payloadPath, 'newer');
      await expect(commitOutput(second, false)).rejects.toBeInstanceOf(OutputExistsError);
      await expect(readFile(layout.path, 'utf8')).resolves.toBe('new');
    } finally {
      await discardOutputStaging(second);
    }
  });

  it('replaces a complete PNG sequence only with overwrite', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'whim-output-'));
    cleanups.push(() => rm(cwd, { recursive: true, force: true }));
    const layout = createOutputLayout(cwd, 'frames', 'png', 30, 31);
    await mkdir(layout.path, { recursive: true });
    await writeFile(join(layout.path, 'stale.txt'), 'old');
    const staging = await createOutputStaging(cwd, layout);
    try {
      await writeFile(join(staging.payloadPath, '0030.png'), 'new');
      await expect(commitOutput(staging, false)).rejects.toBeInstanceOf(OutputExistsError);
      await expect(readFile(join(layout.path, 'stale.txt'), 'utf8')).resolves.toBe('old');
      await expect(commitOutput(staging, true)).resolves.toBeUndefined();
      await expect(readFile(join(layout.path, '0030.png'), 'utf8')).resolves.toBe('new');
      await expect(readdir(layout.path)).resolves.toEqual(['0030.png']);
    } finally {
      await discardOutputStaging(staging);
    }
  });
});
