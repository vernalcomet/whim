import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { EncodeOptions } from '../src/cli/args.js';
import { CaptureSession, type CaptureBackend, type CaptureRect } from '../src/electron/capture.js';
import { AlphaNotEnabledError } from '../src/electron/capabilities.js';
import { executeEncodeJob } from '../src/electron/job.js';
import { RequestCoordinator } from '../src/electron/request.js';
import type { CommandRunner } from '../src/ffmpeg/manager.js';
import { createManagedFfmpegPaths } from '../src/ffmpeg/source.js';
import { WhimCancelledError } from '../src/shared/cancellation.js';
import { PAGE_SOURCE, PROTOCOL_VERSION, type WhimMessage } from '../src/shared/protocol.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const geometry = {
  x: 0,
  y: 0,
  width: 320,
  height: 180,
  viewportWidth: 640,
  viewportHeight: 360,
  devicePixelRatio: 1,
};

function png(width = 320, height = 180, colorType = 6): Buffer {
  const data = Buffer.alloc(33);
  data.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  data.writeUInt32BE(13, 8);
  data.write('IHDR', 12, 'ascii');
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  data[24] = 8;
  data[25] = colorType;
  return data;
}

class JobBackend implements CaptureBackend {
  constructor(
    private readonly coordinator: RequestCoordinator,
    private readonly hasAudio: boolean,
  ) {}

  async send(message: WhimMessage): Promise<void> {
    queueMicrotask(() => {
      const base = {
        source: PAGE_SOURCE,
        version: PROTOCOL_VERSION,
        sessionId: this.coordinator.sessionId,
        requestId: message.requestId,
      };
      if (message.type === 'setup') {
        this.coordinator.handleMessage({ ...base, type: 'ready', payload: { geometry } });
      } else if (message.type === 'audio') {
        this.coordinator.handleMessage({
          ...base,
          type: 'audio',
          payload: this.hasAudio
            ? {
                hasAudio: true,
                audio: { base64: Buffer.from('audio').toString('base64'), format: 'wav' },
              }
            : { hasAudio: false },
        });
      } else if (message.type === 'render') {
        this.coordinator.handleMessage({
          ...base,
          type: 'rendered',
          payload: { frame: (message.payload as { frame: number }).frame, geometry },
        });
      }
    });
  }

  async capture(_rect: CaptureRect): Promise<Buffer> {
    return png();
  }
}

function jobOptions(overrides: Partial<EncodeOptions> = {}): EncodeOptions {
  return {
    startFrame: 30,
    endFrame: 31,
    containerId: 'mainContent',
    frameRate: 30,
    format: 'png',
    retinaMode: false,
    name: 'frames',
    force: false,
    overwrite: false,
    ...overrides,
  };
}

async function fixture(hasAudio = false) {
  const cwd = await mkdtemp(join(tmpdir(), 'whim-job-'));
  cleanups.push(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(join(cwd, 'index.html'), '<div id="mainContent"></div>');
  const workDir = join(cwd, 'work');
  await mkdir(workDir, { recursive: true });
  const calls: Array<{ command: string; args: readonly string[] }> = [];
  const run: CommandRunner = async (command, args) => {
    calls.push({ command, args });
    if (command.endsWith('/ffprobe')) {
      const mediaPath = args.at(-1) ?? '';
      const isAudio = mediaPath.includes('audio');
      const streams = isAudio
        ? [{ codec_type: 'audio', codec_name: 'pcm_s16le' }]
        : [
            {
              codec_type: 'video',
              codec_name: 'h264',
              width: 320,
              height: 180,
              avg_frame_rate: '30/1',
              r_frame_rate: '30/1',
              nb_read_frames: '2',
              duration: String(2 / 30),
            },
            ...(hasAudio ? [{ codec_type: 'audio', codec_name: 'aac' }] : []),
          ];
      return {
        code: 0,
        stdout: JSON.stringify({ streams, format: { duration: String(2 / 30) } }),
        stderr: '',
      };
    }
    if (command.endsWith('/ffmpeg')) {
      const outputPath = args.at(-1);
      if (!outputPath) throw new Error('Missing fake output path');
      if (outputPath.endsWith('%04d.png')) {
        const startIdx = args.lastIndexOf('-start_number');
        const framesIdx = args.indexOf('-frames:v');
        const startFrame = Number(args[startIdx + 1]);
        const count = Number(args[framesIdx + 1]);
        for (let i = 0; i < count; i += 1) {
          const fileName = `${String(startFrame + i).padStart(4, '0')}.png`;
          await writeFile(outputPath.replace('%04d.png', fileName), png(320, 180, 2));
        }
      } else {
        await writeFile(outputPath, args.includes('-update') ? png(320, 180, 2) : Buffer.from('video'));
      }
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  const dependencies = {
    ffmpegPaths: createManagedFfmpegPaths(join(cwd, 'ffmpeg'), '9.1'),
    run,
    workDir,
    alphaSupport: 'supported' as const,
    createCaptureSession: (options: {
      outputDir: string;
      audioOutputDir: string;
      force: boolean;
      onWarning: (message: string) => void;
    }) => {
      const coordinator = new RequestCoordinator('job');
      return new CaptureSession({
        coordinator,
        backend: new JobBackend(coordinator, hasAudio),
        outputDir: options.outputDir,
        audioOutputDir: options.audioOutputDir,
        force: options.force,
        onWarning: options.onWarning,
        settleMs: 0,
      });
    },
  };
  return { cwd, workDir, calls, dependencies };
}

describe('encode job', () => {
  it('writes original-numbered PNG sequences and composites non-alpha output', async () => {
    const { cwd, calls, dependencies } = await fixture();
    const progress: Array<{ stage: string; current?: number; total?: number }> = [];
    const result = await executeEncodeJob(jobOptions(), cwd, {
      ...dependencies,
      onProgress: (entry) => progress.push(entry),
    });
    expect(result.outputPath).toBe(join(cwd, 'frames'));
    await expect(readdir(result.outputPath)).resolves.toEqual(['0030.png', '0031.png']);
    expect(calls.some((call) => call.args.includes('color=c=0x000000:s=320x180:r=1'))).toBe(true);
    expect(calls.filter((call) => call.command.endsWith('/ffmpeg'))).toHaveLength(1);
    expect(progress.filter((entry) => entry.stage === 'capture')).toEqual([
      { stage: 'capture', current: 0, total: 2 },
      { stage: 'capture', current: 1, total: 2 },
      { stage: 'capture', current: 2, total: 2 },
    ]);
  });

  it('warns and ignores audio for PNG output', async () => {
    const { cwd, dependencies } = await fixture(true);
    const result = await executeEncodeJob(
      jobOptions({ startFrame: 0, endFrame: 0, name: 'one', format: 'png' }),
      cwd,
      dependencies,
    );
    expect(result.warnings.some((warning) => warning.includes('ignoring the audio'))).toBe(true);
    await expect(readFile(result.outputPath)).resolves.toBeDefined();
    await expect(readdir(cwd)).resolves.not.toContain('audio.wav');
  });

  it('keeps alpha formats disabled without verified capture support', async () => {
    const { cwd, dependencies } = await fixture();
    await expect(
      executeEncodeJob(jobOptions({ format: 'alpha-webm', name: 'alpha' }), cwd, {
        ...dependencies,
        alphaSupport: 'unknown',
      }),
    ).rejects.toBeInstanceOf(AlphaNotEnabledError);
  });

  it('runs managed FFmpeg with trimmed audio and verifies the result', async () => {
    const { cwd, calls, dependencies } = await fixture(true);
    const result = await executeEncodeJob(
      jobOptions({ format: 'mp4', quality: 'xhigh', name: 'movie' }),
      cwd,
      dependencies,
    );
    expect(result.outputPath).toBe(join(cwd, 'movie.mp4'));
    const encode = calls.find((call) => call.command.endsWith('/ffmpeg'));
    expect(encode?.args).toContain('apad');
    expect(encode?.args).toContain('1');
    expect(encode?.args[encode.args.indexOf('-crf') + 1]).toBe('14');
    expect(calls.some((call) => call.command.endsWith('/ffprobe'))).toBe(true);
    await expect(readFile(result.outputPath, 'utf8')).resolves.toBe('video');
  });

  it('forwards the job abort signal to media commands', async () => {
    const { cwd, dependencies } = await fixture();
    const controller = new AbortController();
    const signals: Array<AbortSignal | undefined> = [];
    const run: CommandRunner = async (command, args, options) => {
      signals.push(options?.signal);
      return dependencies.run(command, args, options);
    };
    await executeEncodeJob(jobOptions({ format: 'mp4', name: 'movie' }), cwd, {
      ...dependencies,
      run,
      signal: controller.signal,
    });
    expect(signals).toContain(controller.signal);
  });

  it('stops before capture when the job is already cancelled', async () => {
    const { cwd, calls, dependencies } = await fixture();
    const controller = new AbortController();
    controller.abort(new Error('stop'));
    let created = false;
    await expect(
      executeEncodeJob(jobOptions(), cwd, {
        ...dependencies,
        signal: controller.signal,
        createCaptureSession: (options) => {
          created = true;
          return dependencies.createCaptureSession(options);
        },
      }),
    ).rejects.toBeInstanceOf(WhimCancelledError);
    expect(created).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('does not start capture when the destination already exists', async () => {
    const { cwd, dependencies } = await fixture();
    await mkdir(join(cwd, 'frames'));
    let created = false;
    await expect(
      executeEncodeJob(jobOptions(), cwd, {
        ...dependencies,
        createCaptureSession: (options) => {
          created = true;
          return dependencies.createCaptureSession(options);
        },
      }),
    ).rejects.toThrow('Output already exists');
    expect(created).toBe(false);
  });

  it('rejects 2x Retina captures unless retinaMode is enabled', async () => {
    const { cwd, dependencies } = await fixture();
    const retinaGeometry = { ...geometry, devicePixelRatio: 2 };
    const createRetinaSession: typeof dependencies.createCaptureSession = (options) => {
      const coordinator = new RequestCoordinator('retina-job');
      const backend: CaptureBackend = {
        async send(message: WhimMessage) {
          queueMicrotask(() => {
            const base = {
              source: PAGE_SOURCE,
              version: PROTOCOL_VERSION,
              sessionId: coordinator.sessionId,
              requestId: message.requestId,
            };
            if (message.type === 'setup') {
              coordinator.handleMessage({ ...base, type: 'ready', payload: { geometry: retinaGeometry } });
            } else if (message.type === 'audio') {
              coordinator.handleMessage({ ...base, type: 'audio', payload: { hasAudio: false } });
            } else if (message.type === 'render') {
              coordinator.handleMessage({
                ...base,
                type: 'rendered',
                payload: { frame: (message.payload as { frame: number }).frame, geometry: retinaGeometry },
              });
            }
          });
        },
        async capture() {
          return png(640, 360, 6);
        },
      };
      return new CaptureSession({
        coordinator,
        backend,
        outputDir: options.outputDir,
        audioOutputDir: options.audioOutputDir,
        force: options.force,
        onWarning: options.onWarning,
        settleMs: 0,
      });
    };

    const retinaDeps = {
      ...dependencies,
      createCaptureSession: createRetinaSession,
      run: async (command: string, args: readonly string[]) => {
        if (command.endsWith('/ffmpeg')) {
          const outputPath = args.at(-1)!;
          await writeFile(outputPath, png(640, 360, 2));
        }
        return { code: 0, stdout: '', stderr: '' };
      },
    };

    await expect(
      executeEncodeJob(
        jobOptions({ startFrame: 0, endFrame: 0, name: 'one', format: 'png' }),
        cwd,
        retinaDeps,
      ),
    ).rejects.toThrow('retina mode is disabled');

    const result = await executeEncodeJob(
      jobOptions({ startFrame: 1, endFrame: 1, name: 'two', format: 'png', retinaMode: true }),
      cwd,
      retinaDeps,
    );
    expect(result.outputWidth).toBe(640);
    expect(result.outputHeight).toBe(360);
  });
});
