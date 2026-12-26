import { randomUUID } from 'node:crypto';
import { link, mkdir, mkdtemp, rename, rm, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { OutputFormat } from '../cli/args.js';
import { frameCount, frameFileName } from '../shared/frames.js';
import { pathExists } from '../shared/paths.js';

export type OutputLayout =
  | { kind: 'file'; path: string; extension: string }
  | { kind: 'sequence'; path: string; extension: '.png' };

export class OutputExistsError extends Error {
  constructor(readonly path: string) {
    super(`Output already exists: ${path}`);
    this.name = 'OutputExistsError';
  }
}

function extensionFor(format: OutputFormat): string {
  if (format === 'png' || format === 'alpha-png') return '.png';
  return `.${format === 'alpha-webm' ? 'webm' : format === 'alpha-mov' ? 'mov' : format}`;
}

export function createOutputLayout(
  cwd: string,
  name: string,
  format: OutputFormat,
  startFrame: number,
  endFrame: number,
): OutputLayout {
  const extension = extensionFor(format);
  const absoluteCwd = resolve(cwd);
  if ((format === 'png' || format === 'alpha-png') && frameCount(startFrame, endFrame) > 1) {
    return { kind: 'sequence', path: join(absoluteCwd, name), extension: '.png' };
  }
  return { kind: 'file', path: join(absoluteCwd, `${name}${extension}`), extension };
}

export function sequenceFilePath(layout: OutputLayout, frame: number): string {
  if (layout.kind !== 'sequence') throw new Error('Output layout is not a PNG sequence.');
  return join(layout.path, frameFileName(frame));
}

export async function assertOutputWritable(layout: OutputLayout, overwrite: boolean): Promise<void> {
  if ((await pathExists(layout.path)) && !overwrite) {
    throw new OutputExistsError(layout.path);
  }
}

export interface OutputStaging {
  readonly layout: OutputLayout;
  readonly rootDir: string;
  readonly payloadPath: string;
}

/**
 * Create a private staging area beside the destination. Both the staging area
 * and destination are on the same filesystem, so rename can finalize atomically.
 */
export async function createOutputStaging(
  cwd: string,
  layout: OutputLayout,
): Promise<OutputStaging> {
  const absoluteCwd = resolve(cwd);
  const rootDir = await mkdtemp(join(absoluteCwd, '.whim-output-'));
  const payloadPath =
    layout.kind === 'sequence'
      ? join(rootDir, 'sequence')
      : join(rootDir, `output${layout.extension}`);
  if (layout.kind === 'sequence') {
    // A sequence is represented by its directory, not by an index.html-like file.
    await mkdir(payloadPath, { recursive: true, mode: 0o700 });
  }
  // For a single file, the encoder or PNG writer creates payloadPath itself.
  return { layout, rootDir, payloadPath };
}

/**
 * Replace the destination only after the complete staged output is available.
 * Single files without overwrite use an exclusive hard link to avoid TOCTOU
 * overwrites; existing destinations replaced with overwrite are moved aside
 * first and restored if rename fails.
 */
export async function commitOutput(
  staging: OutputStaging,
  overwrite: boolean,
): Promise<void> {
  const destination = staging.layout.path;
  if (!overwrite && staging.layout.kind === 'file') {
    try {
      await link(staging.payloadPath, destination);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new OutputExistsError(destination);
      }
      throw error;
    }
    await unlink(staging.payloadPath).catch(() => undefined);
    return;
  }

  const destinationExists = await pathExists(destination);
  if (destinationExists && !overwrite) {
    throw new OutputExistsError(destination);
  }

  const backupPath = join(dirname(destination), `.whim-backup-${randomUUID()}`);
  let backedUp = false;
  try {
    if (destinationExists) {
      await rename(destination, backupPath);
      backedUp = true;
    }
    await rename(staging.payloadPath, destination);
  } catch (error) {
    if (backedUp && (await pathExists(backupPath))) {
      await rename(backupPath, destination);
    }
    throw error;
  }
  if (backedUp) {
    // The new output is already committed. A stale backup must not trigger a
    // rollback or make a successful encode look like a failure.
    await rm(backupPath, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function discardOutputStaging(staging: OutputStaging): Promise<void> {
  await rm(staging.rootDir, { recursive: true, force: true });
}
