import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { WHIM_BUNDLED_RUNTIME_ENV, WHIM_BUNDLED_RUNTIME_VALUE } from '../shared/bundle.js';

export interface PathSetupOptions {
  homeDir: string;
  cliPath: string;
  /** Optional bundled Electron executable; when present no system Node is needed. */
  runtimePath?: string;
  shell?: string;
  binDir?: string;
}

export interface PathSetupResult {
  changed: boolean;
  commandPath: string;
  profilePath: string;
  backupPath?: string;
  reason?: 'already-exists';
}

export class PathSetupError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PathSetupError';
  }
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\"'\"'")}'`;
}

export function profilePathForShell(homeDir: string, shell = '/bin/zsh'): string {
  switch (basename(shell)) {
    case 'zsh':
      return join(homeDir, '.zshrc');
    case 'bash':
      return join(homeDir, '.bash_profile');
    case 'fish':
      return join(homeDir, '.config', 'fish', 'config.fish');
    default:
      return join(homeDir, '.profile');
  }
}

function pathLine(homeDir: string, binDir: string, shell: string): string {
  if (basename(shell) === 'fish') {
    return `set -gx PATH ${shellQuote(binDir)} $PATH`;
  }
  if (binDir === join(homeDir, '.local', 'bin')) {
    return 'export PATH="$HOME/.local/bin:$PATH"';
  }
  return `export PATH=${shellQuote(binDir)}:"$PATH"`;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function writeAtomic(path: string, data: string, mode: number): Promise<void> {
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, data, { encoding: 'utf8', mode, flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function profileContainsPath(content: string, binDir: string, homeDir: string): boolean {
  const defaultBinDir = join(homeDir, '.local', 'bin');
  const exactPattern = new RegExp(`${escapeRegExp(binDir)}(?=$|[:\\s"'])`);
  const homeDefaultPattern = /(?:\$HOME|\$\{HOME\}|~)\/\.local\/bin(?=$|[:\s"'])/;
  return content.split('\n').some((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('PATH')) return false;
    if (exactPattern.test(trimmed)) return true;
    return binDir === defaultBinDir && homeDefaultPattern.test(trimmed);
  });
}

export async function isWhimCommandPresent(
  homeDir: string,
  binDir = join(homeDir, '.local', 'bin'),
): Promise<boolean> {
  return exists(join(binDir, 'whim'));
}

/**
 * Install a user-level whim launcher and add its directory to the detected
 * shell profile. Existing commands are never overwritten.
 */
export async function setupWhimPath(options: PathSetupOptions): Promise<PathSetupResult> {
  const homeDir = resolve(options.homeDir);
  const binDir = resolve(options.binDir ?? join(homeDir, '.local', 'bin'));
  const commandPath = join(binDir, 'whim');
  const profilePath = profilePathForShell(homeDir, options.shell);
  if (await exists(commandPath)) {
    return { changed: false, commandPath, profilePath, reason: 'already-exists' };
  }

  const cliPath = resolve(options.cliPath);
  const runtimePath = options.runtimePath ? resolve(options.runtimePath) : undefined;
  try {
    if (!(await stat(cliPath)).isFile()) throw new Error('not a file');
    if (runtimePath && !(await stat(runtimePath)).isFile()) throw new Error('not a file');
  } catch (error) {
    throw new PathSetupError(`Whim CLI or bundled runtime path is not a file: ${cliPath}`, {
      cause: error,
    });
  }

  const shell = options.shell ?? '/bin/zsh';
  const line = pathLine(homeDir, binDir, shell);
  const originalProfile = await readIfExists(profilePath);
  const originalMode = originalProfile === undefined ? 0o644 : (await stat(profilePath)).mode;
  const profileNeedsUpdate =
    originalProfile === undefined || !profileContainsPath(originalProfile, binDir, homeDir);
  let backupPath: string | undefined;
  let profileChanged = false;
  let commandCreated = false;

  try {
    if (profileNeedsUpdate) {
      await mkdir(dirname(profilePath), { recursive: true });
      if (originalProfile !== undefined) {
        backupPath = `${profilePath}.whim-backup-${randomUUID()}`;
        await copyFile(profilePath, backupPath, constants.COPYFILE_EXCL);
      }
      const separator = originalProfile && !originalProfile.endsWith('\n') ? '\n' : '';
      const updated = `${originalProfile ?? ''}${separator}${line}\n`;
      await writeAtomic(profilePath, updated, originalMode);
      profileChanged = true;
    }

    await mkdir(binDir, { recursive: true, mode: 0o755 });
    const launcher = runtimePath
      ? `#!/bin/sh\nexport ${WHIM_BUNDLED_RUNTIME_ENV}=${WHIM_BUNDLED_RUNTIME_VALUE}\nexport ELECTRON_RUN_AS_NODE=1\nexec ${shellQuote(runtimePath)} ${shellQuote(cliPath)} "$@"\n`
      : `#!/bin/sh\nexec /usr/bin/env node ${shellQuote(cliPath)} "$@"\n`;
    await writeFile(commandPath, launcher, { encoding: 'utf8', mode: 0o755, flag: 'wx' });
    commandCreated = true;
    await chmod(commandPath, 0o755);
    return { changed: true, commandPath, profilePath, backupPath };
  } catch (error) {
    if (commandCreated) await rm(commandPath, { force: true }).catch(() => undefined);
    if (profileChanged) {
      if (originalProfile === undefined) await rm(profilePath, { force: true }).catch(() => undefined);
      else await writeAtomic(profilePath, originalProfile, originalMode).catch(() => undefined);
    }
    if (error instanceof PathSetupError) throw error;
    throw new PathSetupError(`Could not configure Whim PATH: ${String(error)}`, { cause: error });
  }
}
