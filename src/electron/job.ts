import { copyFile, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DEFAULT_RETINA_MODE, type EncodeOptions, type RetinaMode } from '../cli/args.js';
import { throwIfCancelled } from '../shared/cancellation.js';
import { frameCount, frameFileName } from '../shared/frames.js';
import { readPngHeaderFromFile } from '../shared/png.js';
import type { ContainerGeometry } from '../shared/protocol.js';
import { getAudioTiming } from './audio.js';
import { CaptureSession } from './capture.js';
import { assertAlphaFormatEnabled, type AlphaSupport } from './capabilities.js';
import {
  assertOutputWritable,
  commitOutput,
  createOutputLayout,
  createOutputStaging,
  discardOutputStaging,
  type OutputLayout,
  type OutputStaging,
} from './output.js';
import {
  buildPngEncodeArgs,
  buildPngSequenceEncodeArgs,
  buildVideoEncodeArgs,
  runFfmpeg,
  type VideoFormat,
} from '../ffmpeg/encode.js';
import type { CommandRunner } from '../ffmpeg/manager.js';
import { audioStreams, probeMedia } from '../ffmpeg/probe.js';
import type { ManagedFfmpegPaths } from '../ffmpeg/source.js';
import { verifyVideoProbe } from '../ffmpeg/verify.js';

export interface CaptureSessionFactoryOptions {
  outputDir: string;
  audioOutputDir: string;
  force: boolean;
  onWarning: (message: string) => void;
}

export type EncodeProgress =
  | { stage: 'setup' | 'audio' | 'encode' | 'verify' | 'finalize' }
  | { stage: 'capture'; current: number; total: number };

export interface EncodeJobDependencies {
  createCaptureSession: (options: CaptureSessionFactoryOptions) => CaptureSession;
  ffmpegPaths: ManagedFfmpegPaths;
  run: CommandRunner;
  /** Primarily useful for tests and diagnostics; owned work directories are removed. */
  workDir?: string;
  /** Alpha remains disabled until real macOS capture verification succeeds. */
  alphaSupport?: AlphaSupport;
  /** Abort active media commands and stop before the next job stage. */
  signal?: AbortSignal;
  onProgress?: (progress: EncodeProgress) => void;
  onWarning?: (warning: string) => void;
}

export interface EncodeJobResult {
  outputPath: string;
  geometry: ContainerGeometry;
  outputWidth: number;
  outputHeight: number;
  frameCount: number;
  warnings: readonly string[];
}

async function assertTargetIndex(cwd: string): Promise<void> {
  const indexPath = join(cwd, 'index.html');
  try {
    const info = await stat(indexPath);
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    throw new Error(`Target index.html was not found in the CLI working directory: ${indexPath}`);
  }
}

async function validateCapturedFrames(
  files: readonly string[],
  startFrame: number,
  expectedCount: number,
  geometry: ContainerGeometry,
  retinaMode: RetinaMode,
): Promise<{ width: number; height: number }> {
  if (files.length !== expectedCount) {
    throw new Error('Capture returned an unexpected number of frames.');
  }
  let dimensions: { width: number; height: number } | undefined;
  const allowDeviceScale = retinaMode === 1;
  const devicePixelRatio = geometry.devicePixelRatio ?? 1;
  for (let index = 0; index < files.length; index += 1) {
    const frame = startFrame + index;
    const file = files[index];
    if (basename(file) !== frameFileName(frame)) {
      throw new Error(`Captured frame ${frame} has an unexpected file name.`);
    }
    const header = await readPngHeaderFromFile(file);
    if (dimensions && (header.width !== dimensions.width || header.height !== dimensions.height)) {
      throw new Error(`Captured frame ${frame} changed dimensions during the job.`);
    }
    const cssWidth = geometry.width;
    const cssHeight = geometry.height;
    const deviceWidth = Math.round(cssWidth * devicePixelRatio);
    const deviceHeight = Math.round(cssHeight * devicePixelRatio);
    const matchesCss = header.width === cssWidth && header.height === cssHeight;
    const matchesDevice =
      allowDeviceScale && header.width === deviceWidth && header.height === deviceHeight;
    if (!matchesCss && !matchesDevice) {
      const expected = allowDeviceScale
        ? `${cssWidth}x${cssHeight} CSS pixels or ${deviceWidth}x${deviceHeight} device pixels`
        : `${cssWidth}x${cssHeight} pixels (retina mode is disabled)`;
      throw new Error(
        `Captured frame ${frame} is ${header.width}x${header.height}; expected ${expected}. No resizing was performed.`,
      );
    }
    dimensions = { width: header.width, height: header.height };
  }
  if (!dimensions) throw new Error('Capture returned no frames.');
  return dimensions;
}

async function writePngOutputs(
  layout: OutputLayout,
  staging: OutputStaging,
  files: readonly string[],
  startFrame: number,
  format: 'png' | 'alpha-png',
  dimensions: { width: number; height: number },
  ffmpegPaths: ManagedFfmpegPaths,
  run: CommandRunner,
  signal?: AbortSignal,
): Promise<void> {
  if (format === 'png' && layout.kind === 'sequence') {
    throwIfCancelled(signal);
    const framesDir = dirname(files[0]);
    await runFfmpeg(
      ffmpegPaths,
      buildPngSequenceEncodeArgs({
        framesPattern: join(framesDir, '%04d.png'),
        outputPattern: join(staging.payloadPath, '%04d.png'),
        startFrame,
        frameCount: files.length,
        width: dimensions.width,
        height: dimensions.height,
      }),
      run,
      signal,
    );
  }

  for (let index = 0; index < files.length; index += 1) {
    throwIfCancelled(signal);
    const inputPath = files[index];
    const destination =
      layout.kind === 'sequence'
        ? join(staging.payloadPath, basename(inputPath))
        : staging.payloadPath;
    if (format === 'alpha-png') {
      const header = await readPngHeaderFromFile(inputPath);
      if (!header.hasAlpha) {
        throw new Error('Alpha PNG capture did not preserve an alpha channel.');
      }
      await copyFile(inputPath, destination);
    } else if (layout.kind === 'file') {
      await runFfmpeg(
        ffmpegPaths,
        buildPngEncodeArgs({
          inputPath,
          outputPath: destination,
          width: dimensions.width,
          height: dimensions.height,
        }),
        run,
        signal,
      );
    }
    const outputHeader = await readPngHeaderFromFile(destination);
    if (outputHeader.width !== dimensions.width || outputHeader.height !== dimensions.height) {
      throw new Error(`Encoded PNG has unexpected dimensions for frame ${index}.`);
    }
    if (format === 'png' && outputHeader.hasAlpha) {
      throw new Error('Non-alpha PNG output still contains an alpha channel.');
    }
  }

  if (layout.kind === 'sequence') {
    const names = (await readdir(staging.payloadPath)).filter((name) => name.endsWith('.png')).sort();
    const expected = files.map((file) => basename(file)).sort();
    if (JSON.stringify(names) !== JSON.stringify(expected)) {
      throw new Error('PNG sequence does not contain exactly the requested frames.');
    }
  }
}

/**
 * Execute capture, audio, encoding, verification, and atomic finalization as one
 * job. Electron supplies the capture backend; tests can supply a fake one.
 */
export async function executeEncodeJob(
  options: EncodeOptions,
  cwd: string,
  dependencies: EncodeJobDependencies,
): Promise<EncodeJobResult> {
  const absoluteCwd = resolve(cwd);
  const signal = dependencies.signal;
  throwIfCancelled(signal);
  const layout = createOutputLayout(
    absoluteCwd,
    options.name,
    options.format,
    options.startFrame,
    options.endFrame,
  );
  await assertOutputWritable(layout, options.overwrite);
  assertAlphaFormatEnabled(options.format, dependencies.alphaSupport ?? 'unknown');
  await assertTargetIndex(absoluteCwd);

  const expectedCount = frameCount(options.startFrame, options.endFrame);
  const ownsWorkDir = dependencies.workDir === undefined;
  const workDir = resolve(dependencies.workDir ?? (await mkdtemp(join(tmpdir(), 'whim-encode-'))));
  const framesDir = join(workDir, 'frames');
  const audioDir = join(workDir, 'audio');
  await mkdir(framesDir, { recursive: true, mode: 0o700 });
  await mkdir(audioDir, { recursive: true, mode: 0o700 });

  const warnings: string[] = [];
  const warn = (message: string): void => {
    warnings.push(message);
    dependencies.onWarning?.(message);
  };
  const progress = (value: EncodeProgress): void => dependencies.onProgress?.(value);
  let staging: OutputStaging | undefined;
  let capture: CaptureSession | undefined;

  try {
    throwIfCancelled(signal);
    staging = await createOutputStaging(absoluteCwd, layout);
    capture = dependencies.createCaptureSession({
      outputDir: framesDir,
      audioOutputDir: audioDir,
      force: options.force,
      onWarning: warn,
    });

    progress({ stage: 'setup' });
    throwIfCancelled(signal);
    const geometry = await capture.initialize({
      frameRate: options.frameRate,
      startFrame: options.startFrame,
      endFrame: options.endFrame,
      containerId: options.containerId,
    });
    progress({ stage: 'audio' });
    throwIfCancelled(signal);
    const audio = await capture.getAudio();
    const isPng = options.format === 'png' || options.format === 'alpha-png';
    if (isPng && audio) {
      warn('PNG output cannot include audio; ignoring the audio stream.');
    }

    progress({ stage: 'capture', current: 0, total: expectedCount });
    throwIfCancelled(signal);
    const captured = await capture.captureRange(
      options.startFrame,
      options.endFrame,
      (current, total) => progress({ stage: 'capture', current, total }),
    );
    throwIfCancelled(signal);
    const dimensions = await validateCapturedFrames(
      captured.files,
      options.startFrame,
      expectedCount,
      geometry,
      options.retinaMode ?? DEFAULT_RETINA_MODE,
    );

    if (options.format === 'png' || options.format === 'alpha-png') {
      await writePngOutputs(
        layout,
        staging,
        captured.files,
        options.startFrame,
        options.format,
        dimensions,
        dependencies.ffmpegPaths,
        dependencies.run,
        signal,
      );
    } else {
      if (audio) {
        const audioProbe = await probeMedia(
          dependencies.ffmpegPaths,
          audio.path,
          dependencies.run,
          signal,
        );
        if (audioStreams(audioProbe).length !== 1) {
          throw new Error('The returned audio must contain exactly one audio stream.');
        }
      }
      const timing = getAudioTiming(options.startFrame, options.endFrame, options.frameRate);
      throwIfCancelled(signal);
      progress({ stage: 'encode' });
      const outputPath = staging.payloadPath;
      await runFfmpeg(
        dependencies.ffmpegPaths,
        buildVideoEncodeArgs({
          framesPattern: join(framesDir, '%04d.png'),
          startFrame: options.startFrame,
          frameCount: expectedCount,
          frameRate: options.frameRate,
          width: dimensions.width,
          height: dimensions.height,
          format: options.format as VideoFormat,
          quality: options.quality,
          outputPath,
          overwrite: false,
          audioPath: audio?.path,
          audioStart: timing.start,
          duration: timing.duration,
        }),
        dependencies.run,
        signal,
      );
      progress({ stage: 'verify' });
      const outputProbe = await probeMedia(
        dependencies.ffmpegPaths,
        outputPath,
        dependencies.run,
        signal,
      );
      verifyVideoProbe(outputProbe, {
        width: dimensions.width,
        height: dimensions.height,
        frameRate: options.frameRate,
        frameCount: expectedCount,
        duration: timing.duration,
        hasAudio: Boolean(audio),
      });
    }

    progress({ stage: 'finalize' });
    throwIfCancelled(signal);
    await commitOutput(staging, options.overwrite);
    return {
      outputPath: layout.path,
      geometry,
      outputWidth: dimensions.width,
      outputHeight: dimensions.height,
      frameCount: expectedCount,
      warnings,
    };
  } finally {
    capture?.close();
    if (staging) await discardOutputStaging(staging).catch(() => undefined);
    if (ownsWorkDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
