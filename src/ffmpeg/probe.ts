import {
  isWhimCancelledError,
  throwIfCancelled,
} from '../shared/cancellation.js';
import type { CommandRunner } from './manager.js';
import { assertManagedFfmpegBinary, type ManagedFfmpegPaths } from './source.js';

export interface ProbeStream {
  index?: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  nb_frames?: string;
  nb_read_frames?: string;
  duration?: string;
  sample_rate?: string;
  channels?: number;
}

export interface ProbeResult {
  streams: ProbeStream[];
  format: {
    format_name?: string;
    duration?: string;
    [key: string]: unknown;
  };
}

export class FfmpegProbeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FfmpegProbeError';
  }
}

/** Run only the ffprobe binary from Whim's managed source build. */
export async function probeMedia(
  paths: ManagedFfmpegPaths,
  mediaPath: string,
  run: CommandRunner,
  signal?: AbortSignal,
): Promise<ProbeResult> {
  assertManagedFfmpegBinary(paths.ffprobePath, paths);
  let result;
  try {
    throwIfCancelled(signal);
    const args = [
      '-v',
      'error',
      '-show_streams',
      '-show_format',
      '-count_frames',
      '-of',
      'json',
      mediaPath,
    ];
    result = signal
      ? await run(paths.ffprobePath, args, { signal })
      : await run(paths.ffprobePath, args);
    throwIfCancelled(signal);
  } catch (error) {
    if (isWhimCancelledError(error)) throw error;
    throw new FfmpegProbeError(`Could not start managed ffprobe: ${String(error)}`);
  }
  if (result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim();
    throw new FfmpegProbeError(
      `ffprobe failed with exit code ${result.code}.${detail ? `\n${detail}` : ''}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new FfmpegProbeError('ffprobe returned invalid JSON.');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Array.isArray((parsed as { streams?: unknown }).streams) ||
    typeof (parsed as { format?: unknown }).format !== 'object' ||
    (parsed as { format: unknown }).format === null
  ) {
    throw new FfmpegProbeError('ffprobe returned an unexpected media description.');
  }
  return parsed as ProbeResult;
}

export function videoStreams(probe: ProbeResult): ProbeStream[] {
  return probe.streams.filter((stream) => stream.codec_type === 'video');
}

export function audioStreams(probe: ProbeResult): ProbeStream[] {
  return probe.streams.filter((stream) => stream.codec_type === 'audio');
}

export function parseFrameRate(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(value);
  const numerator = match ? Number(match[1]) : Number(value);
  const denominator = match ? Number(match[2]) : 1;
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || numerator <= 0 || denominator <= 0) {
    return undefined;
  }
  return numerator / denominator;
}

export function parseDuration(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const duration = Number(value);
  return Number.isFinite(duration) && duration >= 0 ? duration : undefined;
}
