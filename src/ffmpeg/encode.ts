import {
  DEFAULT_QUALITY,
  supportsQualityPreset,
  type OutputFormat,
  type QualityPreset,
} from '../cli/args.js';
import { throwIfCancelled } from '../shared/cancellation.js';
import { assertManagedFfmpegBinary, type ManagedFfmpegPaths } from './source.js';
import type { CommandRunner } from './manager.js';

export type VideoFormat = Exclude<OutputFormat, 'png' | 'alpha-png'>;

export interface VideoEncodeOptions {
  framesPattern: string;
  startFrame: number;
  frameCount: number;
  frameRate: number;
  width: number;
  height: number;
  format: VideoFormat;
  quality?: QualityPreset;
  outputPath: string;
  overwrite: boolean;
  audioPath?: string;
  audioStart?: number;
  duration: number;
}

export class FfmpegEncodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FfmpegEncodeError';
  }
}

const H264_CRF: Record<QualityPreset, string> = {
  low: '28',
  medium: '23',
  high: '18',
  xhigh: '14',
};

const VP9_CRF: Record<QualityPreset, string> = {
  low: '40',
  medium: '34',
  high: '30',
  xhigh: '22',
};

const PRORES_PROFILE: Record<QualityPreset, { profile: string; pixFmt: string }> = {
  low: { profile: '0', pixFmt: 'yuv422p10le' }, // Proxy
  medium: { profile: '2', pixFmt: 'yuv422p10le' }, // Standard
  high: { profile: '3', pixFmt: 'yuv422p10le' }, // HQ
  xhigh: { profile: '4', pixFmt: 'yuv444p10le' }, // 4444 (non-alpha)
};

function codecArgsFor(format: VideoFormat, quality: QualityPreset): readonly string[] {
  switch (format) {
    case 'mp4':
      return ['-c:v', 'libx264', '-preset', 'slow', '-crf', H264_CRF[quality], '-pix_fmt', 'yuv420p'];
    case 'webm':
      return ['-c:v', 'libvpx-vp9', '-crf', VP9_CRF[quality], '-b:v', '0', '-pix_fmt', 'yuv420p'];
    case 'mov': {
      const preset = PRORES_PROFILE[quality];
      return ['-c:v', 'prores_ks', '-profile:v', preset.profile, '-pix_fmt', preset.pixFmt];
    }
    case 'alpha-webm':
      return [
        '-c:v',
        'libvpx-vp9',
        '-crf',
        VP9_CRF[quality],
        '-b:v',
        '0',
        '-pix_fmt',
        'yuva420p',
        '-auto-alt-ref',
        '0',
      ];
    case 'alpha-mov':
      return ['-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuva444p10le'];
  }
}

function audioCodecArgs(format: VideoFormat): readonly string[] {
  if (format === 'mp4') return ['-c:a', 'aac', '-b:a', '192k'];
  if (format === 'webm' || format === 'alpha-webm') return ['-c:a', 'libopus', '-b:a', '128k'];
  return ['-c:a', 'pcm_s16le'];
}

function assertVideoDimensions(options: VideoEncodeOptions): void {
  if (
    !Number.isInteger(options.width) ||
    !Number.isInteger(options.height) ||
    options.width <= 0 ||
    options.height <= 0
  ) {
    throw new FfmpegEncodeError('Video dimensions must be positive integers.');
  }
  if (
    (options.format === 'mp4' || options.format === 'webm') &&
    (options.width % 2 !== 0 || options.height % 2 !== 0)
  ) {
    throw new FfmpegEncodeError(
      `${options.format} with yuv420p requires even width and height; refusing to resize or pad.`,
    );
  }
}

export function buildVideoEncodeArgs(options: VideoEncodeOptions): string[] {
  assertVideoDimensions(options);
  if (!Number.isFinite(options.frameRate) || options.frameRate <= 0) {
    throw new FfmpegEncodeError('Frame rate must be positive.');
  }
  if (!Number.isSafeInteger(options.frameCount) || options.frameCount <= 0) {
    throw new FfmpegEncodeError('Frame count must be a positive integer.');
  }
  const alpha = options.format === 'alpha-webm' || options.format === 'alpha-mov';
  const args: string[] = ['-hide_banner', '-loglevel', 'error', options.overwrite ? '-y' : '-n'];
  let videoInputIndex = 0;

  if (!alpha) {
    // Composite transparent pixels over pure black before lossy encoding.
    args.push('-f', 'lavfi', '-i', `color=c=0x000000:s=${options.width}x${options.height}:r=${options.frameRate}`);
    videoInputIndex = 1;
  }
  args.push(
    '-framerate',
    String(options.frameRate),
    '-start_number',
    String(options.startFrame),
    '-i',
    options.framesPattern,
  );

  let audioInputIndex: number | undefined;
  if (options.audioPath) {
    audioInputIndex = videoInputIndex + 1;
    args.push('-ss', String(options.audioStart ?? 0), '-i', options.audioPath);
  }

  if (alpha) {
    args.push('-map', '0:v:0');
  } else {
    args.push(
      '-filter_complex',
      `[${videoInputIndex}:v]format=rgba[fg];[${videoInputIndex - 1}:v][fg]overlay=shortest=1[v]`,
      '-map',
      '[v]',
    );
  }

  if (audioInputIndex !== undefined) {
    args.push('-map', `${audioInputIndex}:a:0`, '-af', 'apad');
  } else {
    args.push('-an');
  }
  if (options.quality !== undefined && !supportsQualityPreset(options.format)) {
    throw new FfmpegEncodeError(`Quality presets are not supported for format: ${options.format}`);
  }
  const quality = options.quality ?? DEFAULT_QUALITY;
  args.push(
    ...codecArgsFor(options.format, quality),
    ...(audioInputIndex !== undefined ? audioCodecArgs(options.format) : []),
    '-t',
    String(options.duration),
    '-frames:v',
    String(options.frameCount),
    options.outputPath,
  );
  return args;
}

export interface PngEncodeOptions {
  inputPath: string;
  outputPath: string;
  width: number;
  height: number;
}

export interface PngSequenceEncodeOptions {
  framesPattern: string;
  outputPattern: string;
  startFrame: number;
  frameCount: number;
  width: number;
  height: number;
}

/** Composite one captured RGBA PNG over pure black for non-alpha PNG output. */
export function buildPngEncodeArgs(options: PngEncodeOptions): string[] {
  if (
    !Number.isInteger(options.width) ||
    !Number.isInteger(options.height) ||
    options.width <= 0 ||
    options.height <= 0
  ) {
    throw new FfmpegEncodeError('PNG dimensions must be positive integers.');
  }
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-n',
    '-f',
    'lavfi',
    '-i',
    `color=c=0x000000:s=${options.width}x${options.height}:r=1`,
    '-i',
    options.inputPath,
    '-filter_complex',
    '[0:v][1:v]overlay=shortest=1,format=rgb24[v]',
    '-map',
    '[v]',
    '-frames:v',
    '1',
    '-update',
    '1',
    options.outputPath,
  ];
}

/** Composite a range of captured PNG frames over pure black in one FFmpeg run. */
export function buildPngSequenceEncodeArgs(options: PngSequenceEncodeOptions): string[] {
  if (
    !Number.isInteger(options.width) ||
    !Number.isInteger(options.height) ||
    options.width <= 0 ||
    options.height <= 0
  ) {
    throw new FfmpegEncodeError('PNG dimensions must be positive integers.');
  }
  if (!Number.isSafeInteger(options.frameCount) || options.frameCount <= 0) {
    throw new FfmpegEncodeError('Frame count must be a positive integer.');
  }
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-n',
    '-f',
    'lavfi',
    '-i',
    `color=c=0x000000:s=${options.width}x${options.height}:r=1`,
    '-framerate',
    '1',
    '-start_number',
    String(options.startFrame),
    '-i',
    options.framesPattern,
    '-filter_complex',
    '[0:v][1:v]overlay=shortest=1,format=rgb24[v]',
    '-map',
    '[v]',
    '-start_number',
    String(options.startFrame),
    '-frames:v',
    String(options.frameCount),
    options.outputPattern,
  ];
}

export async function runFfmpeg(
  paths: ManagedFfmpegPaths,
  args: readonly string[],
  run: CommandRunner,
  signal?: AbortSignal,
): Promise<void> {
  assertManagedFfmpegBinary(paths.ffmpegPath, paths);
  throwIfCancelled(signal);
  const result = signal
    ? await run(paths.ffmpegPath, args, { signal })
    : await run(paths.ffmpegPath, args);
  throwIfCancelled(signal);
  if (result.code !== 0) {
    throw new FfmpegEncodeError(
      `FFmpeg failed with exit code ${result.code}.${result.stderr ? `\n${result.stderr}` : ''}`,
    );
  }
}
