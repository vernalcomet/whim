import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { OutputFormat } from '../cli/args.js';
import { frameCount, frameFileName } from '../shared/frames.js';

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
  if ((format === 'png' || format === 'alpha-png') && frameCount(startFrame, endFrame) > 1) {
    return { kind: 'sequence', path: join(cwd, name), extension: '.png' };
  }
  return { kind: 'file', path: join(cwd, `${name}${extension}`), extension };
}

export function sequenceFilePath(layout: OutputLayout, frame: number): string {
  if (layout.kind !== 'sequence') throw new Error('Output layout is not a PNG sequence.');
  return join(layout.path, frameFileName(frame));
}

export async function assertOutputWritable(layout: OutputLayout, overwrite: boolean): Promise<void> {
  try {
    await lstat(layout.path);
    if (!overwrite) throw new OutputExistsError(layout.path);
  } catch (error) {
    if (error instanceof OutputExistsError) throw error;
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
