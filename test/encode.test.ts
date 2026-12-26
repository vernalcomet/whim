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

  it.each([
    ['mp4', 'low', '28', 'yuv420p'],
    ['mp4', 'medium', '23', 'yuv420p'],
    ['mp4', 'high', '18', 'yuv420p'],
    ['mp4', 'xhigh', '14', 'yuv420p'],
    ['webm', 'low', '40', 'yuv420p'],
    ['webm', 'medium', '34', 'yuv420p'],
    ['webm', 'high', '30', 'yuv420p'],
    ['webm', 'xhigh', '22', 'yuv420p'],
    ['mov', 'low', '0', 'yuv422p10le'],
    ['mov', 'medium', '2', 'yuv422p10le'],
    ['mov', 'high', '3', 'yuv422p10le'],
    ['mov', 'xhigh', '4', 'yuv444p10le'],
  ] as const)('maps %s quality %s to expected codec setting', (format, quality, value, pixFmt) => {
    const args = buildVideoEncodeArgs({ ...base, format, quality });
    const flag = format === 'mov' ? '-profile:v' : '-crf';
    expect(args[args.indexOf(flag) + 1]).toBe(value);
    expect(args[args.indexOf('-pix_fmt') + 1]).toBe(pixFmt);
  });

  it('rejects explicit quality presets for alpha-mov', () => {
    expect(() =>
      buildVideoEncodeArgs({ ...base, format: 'alpha-mov', outputPath: '/tmp/out.mov', quality: 'low' }),
    ).toThrow(FfmpegEncodeError);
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
