import { isAbsolute, resolve } from 'node:path';
import { parseArgs, type EncodeOptions } from '../cli/args.js';
import { isRecord } from './protocol.js';

export const WHIM_JOB_ENV = 'WHIM_JOB_CONFIG';

export interface WhimJobConfig {
  cwd: string;
  options: EncodeOptions;
}

function optionsToArgs(options: EncodeOptions): string[] {
  const args = [
    '--encode',
    String(options.startFrame),
    String(options.endFrame),
    '--container-id',
    options.containerId,
    '--frame-rate',
    String(options.frameRate),
    '--format',
    options.format,
    '--name',
    options.name,
  ];
  if (options.quality !== undefined) args.push('--quality', options.quality);
  if (options.retinaMode !== undefined) args.push('--retina-mode', String(options.retinaMode));
  if (options.force) args.push('--force');
  if (options.overwrite) args.push('--overwrite');
  return args;
}

export function serializeJobConfig(config: WhimJobConfig): string {
  return JSON.stringify(config);
}

/** Validate the JSON boundary between the Node CLI and Electron helper. */
export function parseJobConfig(value: string | undefined): WhimJobConfig {
  if (!value) throw new Error('Missing Whim job configuration.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('Whim job configuration is not valid JSON.');
  }
  if (!isRecord(parsed) || typeof parsed.cwd !== 'string' || !isRecord(parsed.options)) {
    throw new Error('Whim job configuration has an invalid shape.');
  }
  if (!isAbsolute(parsed.cwd)) throw new Error('Whim job cwd must be an absolute path.');
  const options = parsed.options as unknown as EncodeOptions;
  const args = optionsToArgs(options);
  const result = parseArgs(args);
  if (result.type !== 'encode') throw new Error('Whim job configuration is not an encode job.');
  return { cwd: resolve(parsed.cwd), options: result.options };
}
