import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { WHIM_BUNDLED_RUNTIME_ENV, WHIM_BUNDLED_RUNTIME_VALUE } from '../shared/bundle.js';
import { FfmpegSourceManager } from './manager.js';
import {
  DEFAULT_FFMPEG_VERSION,
  assertFfmpegVersion,
  assertManagedFfmpegBinary,
  createManagedFfmpegPaths,
  type ManagedFfmpegPaths,
} from './source.js';

export interface ResolveFfmpegPathsOptions {
  signal?: AbortSignal;
  resourcesPath?: string;
  env?: NodeJS.ProcessEnv;
  /** Electron app.isPackaged; never fall back to a development cache. */
  packaged?: boolean;
}

/** True only for a packaged app or an explicitly bundled runtime. */
export function isBundledRuntime(
  env: NodeJS.ProcessEnv = process.env,
  resourcesPath: string | undefined = process.resourcesPath,
  packaged = false,
): boolean {
  if (packaged || env[WHIM_BUNDLED_RUNTIME_ENV] === WHIM_BUNDLED_RUNTIME_VALUE) return true;
  return Boolean(
    resourcesPath &&
      existsSync(join(resourcesPath, 'ffmpeg-media', DEFAULT_FFMPEG_VERSION, 'build.json')),
  );
}

/** Resolve media below the app bundle, never below the user cache or PATH. */
export function bundledFfmpegPaths(
  resourcesPath: string | undefined,
  version = DEFAULT_FFMPEG_VERSION,
): ManagedFfmpegPaths {
  assertFfmpegVersion(version);
  if (!resourcesPath) {
    throw new Error('The bundled FFmpeg resources path is unavailable.');
  }
  return createManagedFfmpegPaths(join(resourcesPath, 'ffmpeg-media'), version);
}

async function assertBundledBuild(paths: ManagedFfmpegPaths, version: string): Promise<void> {
  try {
    const [ffmpeg, ffprobe, marker] = await Promise.all([
      stat(paths.ffmpegPath),
      stat(paths.ffprobePath),
      readFile(paths.markerPath, 'utf8'),
    ]);
    if (!ffmpeg.isFile() || !ffprobe.isFile()) {
      throw new Error('Bundled FFmpeg binaries are not files.');
    }
    const parsed = JSON.parse(marker) as { version?: unknown };
    if (parsed.version !== version) {
      throw new Error(`Bundled FFmpeg version is ${String(parsed.version)}, expected ${version}.`);
    }
  } catch (error) {
    throw new Error(`Bundled FFmpeg ${version} is missing or invalid: ${paths.rootDir}`, {
      cause: error,
    });
  }
  assertManagedFfmpegBinary(paths.ffmpegPath, paths);
  assertManagedFfmpegBinary(paths.ffprobePath, paths);
}

/**
 * Packaged apps must use their bundled media. Development retains the explicit
 * official-source manager as a fallback only outside a bundled runtime.
 */
export async function resolveFfmpegPaths(
  options: ResolveFfmpegPathsOptions = {},
): Promise<ManagedFfmpegPaths> {
  const env = options.env ?? process.env;
  const resourcesPath = options.resourcesPath ?? process.resourcesPath;
  if (isBundledRuntime(env, resourcesPath, options.packaged)) {
    const version = DEFAULT_FFMPEG_VERSION;
    const paths = bundledFfmpegPaths(resourcesPath, version);
    await assertBundledBuild(paths, version);
    return paths;
  }
  return new FfmpegSourceManager().ensureBuilt(options.signal);
}
