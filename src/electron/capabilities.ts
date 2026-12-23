import type { OutputFormat } from '../cli/args.js';

export type AlphaSupport = 'unknown' | 'supported' | 'unsupported';

export function isAlphaFormat(format: OutputFormat): boolean {
  return format === 'alpha-png' || format === 'alpha-webm' || format === 'alpha-mov';
}

export class AlphaNotEnabledError extends Error {
  constructor(format: OutputFormat) {
    super(
      `${format} requires verified macOS alpha capture support. Alpha formats remain disabled until capturePage alpha preservation is tested.`,
    );
    this.name = 'AlphaNotEnabledError';
  }
}

export function assertAlphaFormatEnabled(
  format: OutputFormat,
  support: AlphaSupport,
): void {
  if (isAlphaFormat(format) && support !== 'supported') {
    throw new AlphaNotEnabledError(format);
  }
}
