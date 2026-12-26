import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { cpus, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  cancelledError,
  isWhimCancelledError,
  throwIfCancelled,
} from '../shared/cancellation.js';
import { withHomebrewBuildTools } from './environment.js';
import {
  DEFAULT_FFMPEG_VERSION,
  FFMPEG_OFFICIAL_ORIGIN,
  FFMPEG_PUBLIC_KEY_URL,
  assertFfmpegVersion,
  assertManagedFfmpegBinary,
  createManagedFfmpegPaths,
  ffmpegArchiveUrl,
  ffmpegSignatureUrl,
  type ManagedFfmpegPaths,
} from './source.js';

const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024;

export const DEFAULT_FFMPEG_CONFIGURE_ARGS = [
  '--disable-doc',
  '--disable-debug',
  '--enable-gpl',
  '--enable-libx264',
  '--enable-libvpx',
  '--enable-libopus',
] as const;

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface CommandOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

export type CommandRunner = (
  command: string,
  args: readonly string[],
  options?: CommandOptions,
) => Promise<CommandResult>;

export interface FfmpegSourceManagerOptions {
  cacheRoot?: string;
  version?: string;
  fetch?: typeof fetch;
  run?: CommandRunner;
  env?: NodeJS.ProcessEnv;
  configureArgs?: readonly string[];
}

export class FfmpegBuildError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'FfmpegBuildError';
  }
}

interface BuildMarker {
  version: string;
  archiveSha256: string;
  configureArgs: readonly string[];
}

export const runCommand: CommandRunner = (command, args, options) => {
  const signal = options?.signal;
  if (signal?.aborted) return Promise.reject(cancelledError(signal));

  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      cwd: options?.cwd,
      env: options?.env ?? process.env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let aborted = false;
    let killTimer: NodeJS.Timeout | undefined;

    const onAbort = (): void => {
      if (settled || aborted) return;
      aborted = true;
      child.kill('SIGTERM');
      // FFmpeg can be busy flushing an output. Escalate only if it does not
      // exit after SIGTERM, and wait for close before removing its work files.
      killTimer = setTimeout(() => {
        if (!settled) child.kill('SIGKILL');
      }, 1000);
    };
    const cleanup = (): void => {
      signal?.removeEventListener('abort', onAbort);
      if (killTimer) clearTimeout(killTimer);
    };
    const finish = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < 1024 * 1024) stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 1024 * 1024) stderr += chunk;
    });
    child.on('error', (error) => {
      finish(() => {
        if (aborted) reject(cancelledError(signal!));
        else reject(error);
      });
    });
    child.on('close', (code) => {
      finish(() => {
        if (aborted) reject(cancelledError(signal!));
        else resolve({ code: code ?? 1, stdout, stderr });
      });
    });
    signal?.addEventListener('abort', onAbort, { once: true });
    // Cover an abort that happened between the initial check and listener
    // registration (for example, from a synchronous caller).
    if (signal?.aborted) onAbort();
  });
};

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function runChecked(
  run: CommandRunner,
  command: string,
  args: readonly string[],
  description: string,
  cwd?: string,
  env?: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<CommandResult> {
  let result: CommandResult;
  try {
    throwIfCancelled(signal);
    result = await run(command, args, {
      cwd,
      ...(env ? { env } : {}),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (isWhimCancelledError(error)) throw error;
    throw new FfmpegBuildError(`${description} could not be started: ${String(error)}`, {
      cause: error,
    });
  }
  if (result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim();
    throw new FfmpegBuildError(
      `${description} failed with exit code ${result.code}.${detail ? `\n${detail}` : ''}`,
    );
  }
  return result;
}

async function downloadOfficialFile(
  url: string,
  destination: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<string> {
  const parsed = new URL(url);
  throwIfCancelled(signal);
  if (parsed.origin !== FFMPEG_OFFICIAL_ORIGIN) {
    throw new FfmpegBuildError(`Refusing non-official FFmpeg URL: ${url}`);
  }

  let response: Response;
  try {
    response = signal ? await fetchImpl(parsed, { signal }) : await fetchImpl(parsed);
  } catch (error) {
    if (isWhimCancelledError(error)) throw error;
    throw new FfmpegBuildError(`Could not download ${url}: ${String(error)}`, {
      cause: error,
    });
  }
  if (!response.ok) {
    throw new FfmpegBuildError(`Download failed (${response.status}): ${url}`);
  }
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_DOWNLOAD_BYTES) {
    throw new FfmpegBuildError(`FFmpeg download is too large: ${url}`);
  }
  if (response.url) {
    const finalOrigin = new URL(response.url).origin;
    if (finalOrigin !== FFMPEG_OFFICIAL_ORIGIN) {
      throw new FfmpegBuildError(`Refusing redirected non-official FFmpeg URL: ${response.url}`);
    }
  }

  if (response.body) {
    const reader = response.body.getReader();
    const hash = createHash('sha256');
    const handle = await open(destination, 'wx');
    let totalBytes = 0;
    try {
      while (true) {
        throwIfCancelled(signal);
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_DOWNLOAD_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new FfmpegBuildError(`FFmpeg download is too large: ${url}`);
        }
        hash.update(value);
        await handle.write(value);
      }
      throwIfCancelled(signal);
    } catch (error) {
      await handle.close().catch(() => undefined);
      await rm(destination, { force: true }).catch(() => undefined);
      throw error;
    }
    await handle.close();
    return hash.digest('hex');
  }

  const data = Buffer.from(await response.arrayBuffer());
  throwIfCancelled(signal);
  if (data.byteLength > MAX_DOWNLOAD_BYTES) {
    throw new FfmpegBuildError(`FFmpeg download is too large: ${url}`);
  }
  await writeFile(destination, data, { flag: 'wx' });
  return createHash('sha256').update(data).digest('hex');
}

function sameStringArray(a: unknown, b: readonly string[]): boolean {
  return Array.isArray(a) && a.length === b.length && a.every((value, index) => value === b[index]);
}

async function isUsableBuild(
  paths: ManagedFfmpegPaths,
  version: string,
  configureArgs: readonly string[],
): Promise<boolean> {
  try {
    const marker = JSON.parse(await readFile(paths.markerPath, 'utf8')) as Partial<BuildMarker>;
    if (marker.version !== version) return false;
    if (!sameStringArray(marker.configureArgs, configureArgs)) return false;
    await stat(paths.ffmpegPath);
    await stat(paths.ffprobePath);
    return true;
  } catch {
    return false;
  }
}

export class FfmpegSourceManager {
  readonly version: string;
  readonly paths: ManagedFfmpegPaths;
  private readonly cacheRoot: string;
  private readonly fetchImpl: typeof fetch;
  private readonly run: CommandRunner;
  private readonly env: NodeJS.ProcessEnv;
  private readonly configureArgs: readonly string[];

  constructor(options: FfmpegSourceManagerOptions = {}) {
    this.version = options.version ?? DEFAULT_FFMPEG_VERSION;
    assertFfmpegVersion(this.version);
    this.cacheRoot = resolve(options.cacheRoot ?? join(homedir(), '.whim', 'ffmpeg'));
    this.paths = createManagedFfmpegPaths(this.cacheRoot, this.version);
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof this.fetchImpl !== 'function') {
      throw new FfmpegBuildError('This Node.js version does not provide fetch().');
    }
    this.run = options.run ?? runCommand;
    this.env = withHomebrewBuildTools(options.env ?? process.env);
    this.configureArgs = options.configureArgs ?? DEFAULT_FFMPEG_CONFIGURE_ARGS;
  }

  async ensureBuilt(signal?: AbortSignal): Promise<ManagedFfmpegPaths> {
    throwIfCancelled(signal);
    if (await isUsableBuild(this.paths, this.version, this.configureArgs)) {
      throwIfCancelled(signal);
      assertManagedFfmpegBinary(this.paths.ffmpegPath, this.paths);
      assertManagedFfmpegBinary(this.paths.ffprobePath, this.paths);
      return this.paths;
    }

    await mkdir(this.cacheRoot, { recursive: true });
    const stagingRoot = await mkdtemp(join(this.cacheRoot, '.staging-'));
    let backupRoot: string | undefined;

    try {
      const workDir = join(stagingRoot, 'work');
      await mkdir(workDir, { recursive: true });
      const archivePath = join(workDir, `ffmpeg-${this.version}.tar.gz`);
      const signaturePath = `${archivePath}.asc`;
      const keyPath = join(workDir, 'ffmpeg-devel.asc');

      const archiveSha256 = await downloadOfficialFile(
        ffmpegArchiveUrl(this.version),
        archivePath,
        this.fetchImpl,
        signal,
      );
      await downloadOfficialFile(
        ffmpegSignatureUrl(this.version),
        signaturePath,
        this.fetchImpl,
        signal,
      );
      await downloadOfficialFile(FFMPEG_PUBLIC_KEY_URL, keyPath, this.fetchImpl, signal);
      throwIfCancelled(signal);
      // OpenPGP is needed only while building at packaging/development time.
      // Keep it out of the standalone app's runtime module graph.
      const { verifyFfmpegSignature } = await import('./signature.js');
      await verifyFfmpegSignature({ archivePath, signaturePath, keyPath });

      const extractDir = join(workDir, 'extract');
      await mkdir(extractDir, { recursive: true });
      await runChecked(
        this.run,
        'tar',
        ['-xzf', archivePath, '-C', extractDir],
        'Extracting the official FFmpeg source archive',
        undefined,
        undefined,
        signal,
      );
      const sourceDir = join(extractDir, `ffmpeg-${this.version}`);
      if (!(await pathExists(sourceDir))) {
        throw new FfmpegBuildError('The FFmpeg archive did not contain the expected source directory.');
      }

      await runChecked(
        this.run,
        join(sourceDir, 'configure'),
        [...this.configureArgs],
        'Configuring FFmpeg with required codecs (libx264, libvpx, and libopus development libraries are required; no system FFmpeg fallback)',
        sourceDir,
        this.env,
        signal,
      );
      await runChecked(
        this.run,
        'make',
        ['-j', String(Math.max(1, cpus().length))],
        'Building FFmpeg and ffprobe from the official source',
        sourceDir,
        this.env,
        signal,
      );

      throwIfCancelled(signal);
      const stagingBinDir = join(stagingRoot, 'bin');
      await mkdir(stagingBinDir, { recursive: true });
      const stagingFfmpeg = join(stagingBinDir, 'ffmpeg');
      const stagingFfprobe = join(stagingBinDir, 'ffprobe');
      await copyFile(join(sourceDir, 'ffmpeg'), stagingFfmpeg);
      await copyFile(join(sourceDir, 'ffprobe'), stagingFfprobe);
      await chmod(stagingFfmpeg, 0o755);
      await chmod(stagingFfprobe, 0o755);
      await writeFile(
        join(stagingRoot, 'build.json'),
        `${JSON.stringify(
          {
            version: this.version,
            archiveSha256,
            configureArgs: this.configureArgs,
          } satisfies BuildMarker,
          null,
          2,
        )}\n`,
        { flag: 'wx' },
      );

      // The source tree is no longer needed after the binaries have been copied.
      await rm(workDir, { recursive: true, force: true });

      throwIfCancelled(signal);
      if (await pathExists(this.paths.rootDir)) {
        backupRoot = join(this.cacheRoot, `.backup-${this.version}-${randomUUID()}`);
        await rename(this.paths.rootDir, backupRoot);
      }
      try {
        await rename(stagingRoot, this.paths.rootDir);
      } catch (error) {
        if (backupRoot) await rename(backupRoot, this.paths.rootDir);
        throw error;
      }
      if (backupRoot) await rm(backupRoot, { recursive: true, force: true });

      assertManagedFfmpegBinary(this.paths.ffmpegPath, this.paths);
      assertManagedFfmpegBinary(this.paths.ffprobePath, this.paths);
      throwIfCancelled(signal);
      return this.paths;
    } finally {
      await rm(stagingRoot, { recursive: true, force: true });
      if (backupRoot && (await pathExists(backupRoot))) {
        // A failed replacement must not discard the previous installation.
        if (!(await pathExists(this.paths.rootDir))) {
          await rename(backupRoot, this.paths.rootDir);
        }
      }
    }
  }
}
