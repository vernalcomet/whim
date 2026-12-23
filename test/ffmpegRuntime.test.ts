import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WHIM_BUNDLED_RUNTIME_ENV, WHIM_BUNDLED_RUNTIME_VALUE } from '../src/shared/bundle.js';
import {
  bundledFfmpegPaths,
  isBundledRuntime,
  resolveFfmpegPaths,
} from '../src/ffmpeg/runtime.js';

async function bundledFixture() {
  const resourcesPath = await mkdtemp(join(tmpdir(), 'whim-bundle-'));
  const paths = bundledFfmpegPaths(resourcesPath);
  await mkdir(paths.binDir, { recursive: true });
  await writeFile(paths.ffmpegPath, 'ffmpeg', { mode: 0o755 });
  await writeFile(paths.ffprobePath, 'ffprobe', { mode: 0o755 });
  await writeFile(paths.markerPath, JSON.stringify({ version: '9.1' }));
  return { resourcesPath, paths };
}

describe('bundled FFmpeg runtime', () => {
  it('resolves media only below the app resources directory', async () => {
    const { resourcesPath, paths } = await bundledFixture();
    try {
      expect(paths.rootDir).toBe(join(resourcesPath, 'ffmpeg-media', '9.1'));
      await expect(
        resolveFfmpegPaths({
          resourcesPath,
          env: { [WHIM_BUNDLED_RUNTIME_ENV]: WHIM_BUNDLED_RUNTIME_VALUE },
        }),
      ).resolves.toEqual(paths);
    } finally {
      await rm(resourcesPath, { recursive: true, force: true });
    }
  });

  it('detects a bundle from its marker without the environment flag', async () => {
    const { resourcesPath } = await bundledFixture();
    try {
      expect(isBundledRuntime({}, resourcesPath)).toBe(true);
    } finally {
      await rm(resourcesPath, { recursive: true, force: true });
    }
  });

  it('fails instead of using a cache or PATH when the bundle is incomplete', async () => {
    const resourcesPath = await mkdtemp(join(tmpdir(), 'whim-bundle-missing-'));
    try {
      await expect(
        resolveFfmpegPaths({
          resourcesPath,
          env: { [WHIM_BUNDLED_RUNTIME_ENV]: WHIM_BUNDLED_RUNTIME_VALUE },
        }),
      ).rejects.toThrow('Bundled FFmpeg');
    } finally {
      await rm(resourcesPath, { recursive: true, force: true });
    }
  });

  it('never falls back when Electron reports a packaged app with a missing marker', async () => {
    const resourcesPath = await mkdtemp(join(tmpdir(), 'whim-bundle-packaged-'));
    try {
      expect(isBundledRuntime({}, resourcesPath, true)).toBe(true);
      await expect(
        resolveFfmpegPaths({ resourcesPath, env: {}, packaged: true }),
      ).rejects.toThrow('Bundled FFmpeg');
    } finally {
      await rm(resourcesPath, { recursive: true, force: true });
    }
  });
});
