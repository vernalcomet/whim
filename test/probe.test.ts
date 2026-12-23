import { describe, expect, it, vi } from 'vitest';
import {
  audioStreams,
  parseFrameRate,
  probeMedia,
  videoStreams,
  FfmpegProbeError,
} from '../src/ffmpeg/probe.js';
import { createManagedFfmpegPaths } from '../src/ffmpeg/source.js';
import { readPngHeader } from '../src/shared/png.js';

const paths = createManagedFfmpegPaths('/tmp/whim-ffmpeg', '9.1');

describe('managed ffprobe', () => {
  it('uses the managed ffprobe and parses streams', async () => {
    const run = vi.fn().mockResolvedValue({
      code: 0,
      stdout: JSON.stringify({
        streams: [
          { codec_type: 'video', codec_name: 'h264', width: 320, height: 180 },
          { codec_type: 'audio', codec_name: 'aac' },
        ],
        format: { format_name: 'mov,mp4', duration: '0.1' },
      }),
      stderr: '',
    });
    const probe = await probeMedia(paths, '/tmp/out.mp4', run);
    expect(run).toHaveBeenCalledWith(paths.ffprobePath, expect.arrayContaining(['-show_streams']));
    expect(videoStreams(probe)).toHaveLength(1);
    expect(audioStreams(probe)).toHaveLength(1);
  });

  it('surfaces ffprobe failures', async () => {
    const run = vi.fn().mockResolvedValue({ code: 1, stdout: '', stderr: 'bad media' });
    await expect(probeMedia(paths, '/tmp/bad', run)).rejects.toBeInstanceOf(FfmpegProbeError);
  });

  it('parses rational frame rates', () => {
    expect(parseFrameRate('30000/1001')).toBeCloseTo(29.97002997);
    expect(parseFrameRate('30')).toBe(30);
    expect(parseFrameRate('0/0')).toBeUndefined();
  });
});

describe('PNG header validation', () => {
  it('reads dimensions and alpha color type', () => {
    const png = Buffer.alloc(33);
    png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
    png.writeUInt32BE(13, 8);
    png.write('IHDR', 12, 'ascii');
    png.writeUInt32BE(320, 16);
    png.writeUInt32BE(180, 20);
    png[24] = 8;
    png[25] = 6;
    expect(readPngHeader(png)).toMatchObject({ width: 320, height: 180, hasAlpha: true });
  });

  it('rejects non-PNG data', () => {
    expect(() => readPngHeader(Buffer.from('not a png'))).toThrow('valid PNG');
  });
});
