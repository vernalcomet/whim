import { extname } from 'node:path';

export const FORMATS = [
  'mp4',
  'png',
  'webm',
  'mov',
  'alpha-png',
  'alpha-webm',
  'alpha-mov',
] as const;

export type OutputFormat = (typeof FORMATS)[number];

export const QUALITY_PRESETS = ['low', 'medium', 'high', 'xhigh'] as const;

export type QualityPreset = (typeof QUALITY_PRESETS)[number];

export const DEFAULT_QUALITY: QualityPreset = 'high';

export type RetinaMode = 0 | 1;

export const DEFAULT_RETINA_MODE: RetinaMode = 0;

export function supportsQualityPreset(format: OutputFormat): boolean {
  return format === 'mp4' || format === 'webm' || format === 'mov' || format === 'alpha-webm';
}

export interface EncodeOptions {
  startFrame: number;
  endFrame: number;
  containerId: string;
  frameRate: number;
  format: OutputFormat;
  quality?: QualityPreset;
  retinaMode?: RetinaMode;
  name: string;
  force: boolean;
  overwrite: boolean;
}

export type ParsedArgs =
  | { type: 'version' }
  | { type: 'help' }
  | { type: 'help-md' }
  | { type: 'encode'; options: EncodeOptions };

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

function parseFrame(value: string | undefined, option: string): number {
  if (value === undefined || !/^\d+$/.test(value)) {
    throw new CliUsageError(`${option} requires a non-negative integer frame number.`);
  }
  const frame = Number(value);
  if (!Number.isSafeInteger(frame)) {
    throw new CliUsageError(`${option} frame number is too large.`);
  }
  return frame;
}

function parseFrameRate(value: string): number {
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) {
    throw new CliUsageError('Frame rate must be a positive decimal number.');
  }
  const frameRate = Number(value);
  if (!Number.isFinite(frameRate) || frameRate <= 0) {
    throw new CliUsageError('Frame rate must be a positive decimal number.');
  }
  return frameRate;
}

function parseContainerId(value: string): string {
  const containerId = value.trim();
  if (containerId.length === 0 || /[\0-\x1f\x7f]/.test(containerId)) {
    throw new CliUsageError('Container ID must not be empty or contain control characters.');
  }
  return containerId;
}

function parseName(value: string): string {
  const name = value.trim();
  if (
    name.length === 0 ||
    name === '.' ||
    name === '..' ||
    name.startsWith('.') ||
    /[\/\\\0-\x1f\x7f]/.test(name) ||
    extname(name).length > 0
  ) {
    throw new CliUsageError(
      'Output name must be a safe file name without an extension or path separators.',
    );
  }
  return name;
}

function parseFormat(value: string): OutputFormat {
  if (!FORMATS.includes(value as OutputFormat)) {
    throw new CliUsageError(`Unknown format: ${value}`);
  }
  return value as OutputFormat;
}

function parseQuality(value: string): QualityPreset {
  if (!QUALITY_PRESETS.includes(value as QualityPreset)) {
    throw new CliUsageError(
      `Unknown quality preset: ${value}. Expected one of: ${QUALITY_PRESETS.join(', ')}.`,
    );
  }
  return value as QualityPreset;
}

function parseRetinaMode(value: string): RetinaMode {
  if (value === '0') return 0;
  if (value === '1') return 1;
  throw new CliUsageError('--retina-mode must be 0 or 1.');
}

interface ValueResult {
  value: string;
  nextIndex: number;
}

function readValue(
  argv: readonly string[],
  index: number,
  inlineValue: string | undefined,
  option: string,
): ValueResult {
  if (inlineValue !== undefined) {
    if (inlineValue.length === 0) {
      throw new CliUsageError(`${option} requires a value.`);
    }
    return { value: inlineValue, nextIndex: index };
  }
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('-')) {
    throw new CliUsageError(`${option} requires a value.`);
  }
  return { value, nextIndex: index + 1 };
}

/**
 * Parse Whim arguments without starting Electron or ffmpeg.
 * Options may appear before or after --encode, but the two frame numbers
 * must immediately follow --encode.
 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  if (argv.length === 0) {
    throw new CliUsageError('No command specified.');
  }

  if (argv.length === 1) {
    const only = argv[0];
    if (only === '-v' || only === '--version') return { type: 'version' };
    if (only === '-h' || only === '--help') return { type: 'help' };
    if (only === '-hm' || only === '--help-md') return { type: 'help-md' };
  }

  let encodeSeen = false;
  let startFrame: number | undefined;
  let endFrame: number | undefined;
  let containerId = 'mainContent';
  let frameRate = 30;
  let format: OutputFormat = 'mp4';
  let quality: QualityPreset | undefined;
  let retinaMode: RetinaMode | undefined;
  let name = 'out';
  let force = false;
  let overwrite = false;
  const seen = new Set<string>();
  const canonicalOption = (option: string): string => {
    switch (option) {
      case '-c':
        return '--container-id';
      case '-fr':
        return '--frame-rate';
      case '-f':
        return '--format';
      case '-q':
        return '--quality';
      case '-r':
        return '--retina-mode';
      case '-n':
        return '--name';
      default:
        return option;
    }
  };

  const markSeen = (option: string): void => {
    const canonical = canonicalOption(option);
    if (seen.has(canonical)) {
      throw new CliUsageError(`Option specified more than once: ${canonical}`);
    }
    seen.add(canonical);
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (
      token === '-v' ||
      token === '--version' ||
      token === '-h' ||
      token === '--help' ||
      token === '-hm' ||
      token === '--help-md'
    ) {
      throw new CliUsageError(`${token} cannot be combined with other arguments.`);
    }

    if (token === '-e' || token === '--encode') {
      if (encodeSeen) {
        throw new CliUsageError('Encode command specified more than once.');
      }
      encodeSeen = true;
      startFrame = parseFrame(argv[index + 1], 'Start frame');
      endFrame = parseFrame(argv[index + 2], 'End frame');
      index += 2;
      continue;
    }

    const equalsIndex = token.startsWith('--') ? token.indexOf('=') : -1;
    const option = equalsIndex >= 0 ? token.slice(0, equalsIndex) : token;
    const inlineValue = equalsIndex >= 0 ? token.slice(equalsIndex + 1) : undefined;

    if (option === '--force' || option === '--overwrite') {
      if (inlineValue !== undefined) {
        throw new CliUsageError(`${option} does not take a value.`);
      }
      markSeen(option);
      if (option === '--force') force = true;
      else overwrite = true;
      continue;
    }

    if (
      option === '-c' ||
      option === '--container-id' ||
      option === '-fr' ||
      option === '--frame-rate' ||
      option === '-f' ||
      option === '--format' ||
      option === '-q' ||
      option === '--quality' ||
      option === '-r' ||
      option === '--retina-mode' ||
      option === '-n' ||
      option === '--name'
    ) {
      markSeen(option);
      const result = readValue(argv, index, inlineValue, option);
      index = result.nextIndex;
      switch (option) {
        case '-c':
        case '--container-id':
          containerId = parseContainerId(result.value);
          break;
        case '-fr':
        case '--frame-rate':
          frameRate = parseFrameRate(result.value);
          break;
        case '-f':
        case '--format':
          format = parseFormat(result.value);
          break;
        case '-q':
        case '--quality':
          quality = parseQuality(result.value);
          break;
        case '-r':
        case '--retina-mode':
          retinaMode = parseRetinaMode(result.value);
          break;
        case '-n':
        case '--name':
          name = parseName(result.value);
          break;
      }
      continue;
    }

    throw new CliUsageError(`Unknown or misplaced argument: ${token}`);
  }

  if (!encodeSeen || startFrame === undefined || endFrame === undefined) {
    throw new CliUsageError('Encode requires --encode <startFrame> <endFrame>.');
  }
  if (startFrame > endFrame) {
    throw new CliUsageError('Start frame must be less than or equal to end frame.');
  }
  if (quality !== undefined && !supportsQualityPreset(format)) {
    throw new CliUsageError(`--quality is not supported for format: ${format}`);
  }

  return {
    type: 'encode',
    options: {
      startFrame,
      endFrame,
      containerId,
      frameRate,
      format,
      ...(quality !== undefined ? { quality } : {}),
      ...(retinaMode !== undefined ? { retinaMode } : {}),
      name,
      force,
      overwrite,
    },
  };
}
