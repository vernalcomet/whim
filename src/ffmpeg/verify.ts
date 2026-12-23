import {
  audioStreams,
  parseDuration,
  parseFrameRate,
  videoStreams,
  type ProbeResult,
} from './probe.js';

export interface ExpectedVideoProbe {
  width: number;
  height: number;
  frameRate: number;
  frameCount: number;
  duration: number;
  hasAudio: boolean;
}

export class VideoVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VideoVerificationError';
  }
}

function numericFrameCount(video: { nb_frames?: string; nb_read_frames?: string }): number | undefined {
  const value = video.nb_read_frames ?? video.nb_frames;
  if (!value || value === 'N/A') return undefined;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

/** Verify the actual encoded streams rather than trusting FFmpeg's exit code. */
export function verifyVideoProbe(
  probe: ProbeResult,
  expected: ExpectedVideoProbe,
): void {
  const videos = videoStreams(probe);
  if (videos.length !== 1) {
    throw new VideoVerificationError(`Expected one video stream, found ${videos.length}.`);
  }
  const video = videos[0];
  if (video.width !== expected.width || video.height !== expected.height) {
    throw new VideoVerificationError(
      `Encoded dimensions ${video.width}x${video.height} do not match ${expected.width}x${expected.height}.`,
    );
  }
  const actualRate = parseFrameRate(video.avg_frame_rate ?? video.r_frame_rate);
  const rateTolerance = Math.max(0.001, expected.frameRate * 0.001);
  if (actualRate === undefined || Math.abs(actualRate - expected.frameRate) > rateTolerance) {
    throw new VideoVerificationError(
      `Encoded frame rate ${video.avg_frame_rate ?? video.r_frame_rate ?? 'unknown'} does not match ${expected.frameRate}.`,
    );
  }
  const actualCount = numericFrameCount(video);
  if (actualCount === undefined || actualCount !== expected.frameCount) {
    throw new VideoVerificationError(
      `Encoded frame count ${actualCount ?? 'unknown'} does not match ${expected.frameCount}.`,
    );
  }
  const audioCount = audioStreams(probe).length;
  if (expected.hasAudio ? audioCount < 1 : audioCount !== 0) {
    throw new VideoVerificationError(
      `Encoded audio stream presence does not match the requested audio input (${audioCount} found).`,
    );
  }
  const actualDuration = parseDuration(video.duration ?? probe.format.duration);
  if (
    actualDuration !== undefined &&
    Math.abs(actualDuration - expected.duration) > Math.max(0.1, 1 / expected.frameRate)
  ) {
    throw new VideoVerificationError(
      `Encoded duration ${actualDuration} does not match ${expected.duration}.`,
    );
  }
}
