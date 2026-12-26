import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FFMPEG_CONFIGURE_ARGS,
  FfmpegSourceManager,
} from '../src/ffmpeg/manager.js';
import {
  assertManagedFfmpegBinary,
  createManagedFfmpegPaths,
  ffmpegArchiveUrl,
  ffmpegSignatureUrl,
} from '../src/ffmpeg/source.js';

describe('official FFmpeg source paths', () => {
  it('uses official release URLs', () => {
    expect(ffmpegArchiveUrl('9.1')).toBe(
      'https://ffmpeg.org/releases/ffmpeg-9.1.tar.gz',
    );
    expect(ffmpegSignatureUrl('9.1')).toBe(
      'https://ffmpeg.org/releases/ffmpeg-9.1.tar.gz.asc',
    );
  });

  it('rejects versions that could alter the download URL', () => {
    expect(() => ffmpegArchiveUrl('../system')).toThrow();
  });

  it('keeps managed binaries inside Whim cache and rejects Homebrew paths', () => {
    const paths = createManagedFfmpegPaths('/Users/test/.whim/ffmpeg', '9.1');
    expect(() =>
      assertManagedFfmpegBinary(paths.ffmpegPath, paths),
    ).not.toThrow();
    expect(() =>
      assertManagedFfmpegBinary('/opt/homebrew/bin/ffmpeg', paths),
    ).toThrow(/outside the managed FFmpeg directory/);
  });

  it('rejects a managed-bin symlink to an external executable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'whim-ffmpeg-link-'));
    try {
      const paths = createManagedFfmpegPaths(root, '9.1');
      await mkdir(paths.binDir, { recursive: true });
      const outside = join(root, 'outside-ffmpeg');
      await writeFile(outside, 'external');
      await symlink(outside, paths.ffmpegPath);
      expect(() => assertManagedFfmpegBinary(paths.ffmpegPath, paths)).toThrow(
        /outside the managed FFmpeg directory/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('FfmpegSourceManager', () => {
  it('reuses a valid managed build without consulting PATH or the network', async () => {
    const cacheRoot = await mkdtemp(join(tmpdir(), 'whim-ffmpeg-test-'));
    try {
      const paths = createManagedFfmpegPaths(cacheRoot, '9.1');
      await mkdir(paths.binDir, { recursive: true });
      await writeFile(paths.ffmpegPath, 'ffmpeg', { mode: 0o755 });
      await writeFile(paths.ffprobePath, 'ffprobe', { mode: 0o755 });
      await writeFile(
        paths.markerPath,
        JSON.stringify({
          version: '9.1',
          archiveSha256: 'test',
          configureArgs: DEFAULT_FFMPEG_CONFIGURE_ARGS,
        }),
      );
      const run = vi.fn();
      const fetch = vi.fn();
      const manager = new FfmpegSourceManager({ cacheRoot, version: '9.1', run, fetch });
      await expect(manager.ensureBuilt()).resolves.toEqual(paths);
      expect(run).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      await rm(cacheRoot, { recursive: true, force: true });
    }
  });

  it('rebuilds when configureArgs in build.json do not match', async () => {
    const cacheRoot = await mkdtemp(join(tmpdir(), 'whim-ffmpeg-test-'));
    try {
      const paths = createManagedFfmpegPaths(cacheRoot, '9.1');
      await mkdir(paths.binDir, { recursive: true });
      await writeFile(paths.ffmpegPath, 'ffmpeg', { mode: 0o755 });
      await writeFile(paths.ffprobePath, 'ffprobe', { mode: 0o755 });
      await writeFile(
        paths.markerPath,
        JSON.stringify({ version: '9.1', archiveSha256: 'test', configureArgs: ['--old-flag'] }),
      );
      const fetch = vi.fn().mockRejectedValue(new Error('rebuild triggered'));
      const manager = new FfmpegSourceManager({ cacheRoot, version: '9.1', fetch });
      await expect(manager.ensureBuilt()).rejects.toThrow(/rebuild triggered/);
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      await rm(cacheRoot, { recursive: true, force: true });
    }
  });
});
