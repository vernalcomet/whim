import { describe, expect, it, vi } from 'vitest';
import {
  buildPngSequenceEncodeArgs,
  buildVideoEncodeArgs,
  FfmpegEncodeError,
  runFfmpeg,
} from '../src/ffmpeg/encode.js';
import { createManagedFfmpegPaths } from '../src/ffmpeg/source.js';

const base = {
  framesPattern: '/tmp/frames/%04d.png',
  startFrame: 30,
  frameCount: 3,
  frameRate: 30,
  width: 320,
  height: 180,
  outputPath: '/tmp/out.mp4',
  overwrite: false,
  duration: 0.1,
};

describe('FFmpeg command construction', () => {
  it('composites non-alpha video over pure black', () => {
    const args = buildVideoEncodeArgs({ ...base, format: 'mp4' });
    expect(args).toContain('color=c=0x000000:s=320x180:r=30');
    expect(args.join(' ')).toContain('overlay=shortest=1');
    expect(args).toContain('-n');
    expect(args.at(-1)).toBe('/tmp/out.mp4');
  });

  it('preserves alpha for alpha formats and trims/pads audio', () => {
    const args = buildVideoEncodeArgs({
      ...base,
      format: 'alpha-webm',
      outputPath: '/tmp/out.webm',
      audioPath: '/tmp/audio.wav',
      audioStart: 1,
      overwrite: true,
    });
    expect(args).toContain('yuva420p');
    expect(args).not.toContain('color=c=0x000000:s=320x180:r=30');
    expect(args).toContain('apad');
    expect(args).toContain('-y');
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('/tmp/audio.wav'));
  });

  it('builds a single FFmpeg command for non-alpha PNG sequences', () => {
    const args = buildPngSequenceEncodeArgs({
      framesPattern: '/tmp/frames/%04d.png',
      outputPattern: '/tmp/out/%04d.png',
      startFrame: 10,
      frameCount: 5,
      width: 320,
      height: 180,
    });
    expect(args).toContain('color=c=0x000000:s=320x180:r=1');
    expect(args).toContain('[0:v][1:v]overlay=shortest=1,format=rgb24[v]');
    expect(args).toContain('10');
    expect(args).toContain('5');
    expect(args.at(-1)).toBe('/tmp/out/%04d.png');
  });
});

describe('runFfmpeg', () => {
  it('uses only the managed binary and surfaces failures', async () => {
    const paths = createManagedFfmpegPaths('/tmp/whim-ffmpeg', '9.1');
    const run = vi.fn().mockResolvedValue({ code: 1, stdout: '', stderr: 'bad' });
    await expect(runFfmpeg(paths, [], run)).rejects.toBeInstanceOf(FfmpegEncodeError);
    expect(run).toHaveBeenCalledWith(paths.ffmpegPath, []);
  });
});
