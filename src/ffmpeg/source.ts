import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const FFMPEG_OFFICIAL_ORIGIN = 'https://ffmpeg.org';
export const DEFAULT_FFMPEG_VERSION = '9.1';
export const FFMPEG_PUBLIC_KEY_URL = `${FFMPEG_OFFICIAL_ORIGIN}/ffmpeg-devel.asc`;
export const FFMPEG_PUBLIC_KEY_FINGERPRINT =
  'FCF986EA15E6E293A5644F10B4322F04D67658D8';

const VERSION_PATTERN = /^\d+\.\d+(?:\.\d+)?$/;

export function assertFfmpegVersion(version: string): void {
  if (!VERSION_PATTERN.test(version)) {
    throw new Error(`Invalid FFmpeg version: ${version}`);
  }
}

export function ffmpegArchiveUrl(version = DEFAULT_FFMPEG_VERSION): string {
  assertFfmpegVersion(version);
  return `${FFMPEG_OFFICIAL_ORIGIN}/releases/ffmpeg-${version}.tar.gz`;
}

export function ffmpegSignatureUrl(version = DEFAULT_FFMPEG_VERSION): string {
  return `${ffmpegArchiveUrl(version)}.asc`;
}

export interface ManagedFfmpegPaths {
  rootDir: string;
  binDir: string;
  ffmpegPath: string;
  ffprobePath: string;
  markerPath: string;
}

export function createManagedFfmpegPaths(
  cacheRoot: string,
  version = DEFAULT_FFMPEG_VERSION,
): ManagedFfmpegPaths {
  assertFfmpegVersion(version);
  const rootDir = join(resolve(cacheRoot), version);
  const binDir = join(rootDir, 'bin');
  return {
    rootDir,
    binDir,
    ffmpegPath: join(binDir, 'ffmpeg'),
    ffprobePath: join(binDir, 'ffprobe'),
    markerPath: join(rootDir, 'build.json'),
  };
}

export function assertPathInside(parent: string, candidate: string, label: string): void {
  const parentPath = resolve(parent);
  const candidatePath = resolve(candidate);
  const relation = relative(parentPath, candidatePath);
  if (relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
    throw new Error(`${label} is outside the managed FFmpeg directory: ${candidatePath}`);
  }
}

export function assertManagedFfmpegBinary(
  candidate: string,
  paths: ManagedFfmpegPaths,
): void {
  assertPathInside(paths.binDir, candidate, 'FFmpeg binary');
  // Lexical checks alone would allow a managed-bin symlink to escape to a
  // Homebrew or system executable. Existing files can be checked synchronously;
  // the path-only checks above still cover not-yet-created build outputs.
  if (existsSync(candidate) && existsSync(paths.binDir)) {
    assertPathInside(
      realpathSync(paths.binDir),
      realpathSync(candidate),
      'FFmpeg binary',
    );
  }
}
