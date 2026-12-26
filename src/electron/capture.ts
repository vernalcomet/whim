import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  AudioResponsePayload,
  ContainerGeometry,
  ReadyPayload,
  RenderedPayload,
  SetupPayload,
  WhimMessage,
} from '../shared/protocol.js';
import { isRecord } from '../shared/protocol.js';
import { frameFileName } from '../shared/frames.js';
import { saveAudioPayload, type SavedAudio } from './audio.js';
import {
  RequestCoordinator,
  WhimPageError,
  WhimProtocolError,
  type RequestHandle,
} from './request.js';

export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaptureBackend {
  send(message: WhimMessage): void | Promise<void>;
  /** Grow a native capture view when the measured container exceeds it. */
  prepareCapture?(rect: CaptureRect): void | Promise<void>;
  capture(rect: CaptureRect): Promise<Buffer>;
}

export interface CaptureSessionOptions {
  coordinator: RequestCoordinator;
  backend: CaptureBackend;
  outputDir: string;
  /** Audio is kept outside a PNG sequence's final staging directory. */
  audioOutputDir?: string;
  settleMs?: number;
  captureTimeoutMs?: number;
  offset?: { x: number; y: number };
  /** Permit page-reported JavaScript errors, never transport or I/O failures. */
  force?: boolean;
  onWarning?: (message: string) => void;
}

export interface CaptureResult {
  files: string[];
  geometry: ContainerGeometry;
  audio?: SavedAudio;
}

const DEFAULT_SETTLE_MS = 20;
const DEFAULT_CAPTURE_TIMEOUT_MS = 60_000;

export class WhimCaptureTimeoutError extends Error {
  constructor(
    readonly frame: number,
    readonly requestId: string,
  ) {
    super(`capturePage timed out for frame ${frame} (${requestId}).`);
    this.name = 'WhimCaptureTimeoutError';
  }
}

export class WhimCapturePreparationTimeoutError extends Error {
  constructor(readonly frame: number) {
    super(`Capture preparation timed out for frame ${frame}.`);
    this.name = 'WhimCapturePreparationTimeoutError';
  }
}

async function withTimeout<T>(
  operation: () => T | PromiseLike<T>,
  timeoutMs: number,
  createError: () => Error,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(createError()), timeoutMs);
  });
  try {
    return await Promise.race([operation(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function normalizeGeometry(geometry: ContainerGeometry): ContainerGeometry {
  if (!isRecord(geometry)) throw new WhimProtocolError('Missing container geometry.');
  const values = [
    geometry.x,
    geometry.y,
    geometry.width,
    geometry.height,
    geometry.viewportWidth,
    geometry.viewportHeight,
  ];
  if (values.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new WhimProtocolError('Container geometry contains non-numeric values.');
  }
  for (const value of [geometry.scrollX, geometry.scrollY, geometry.devicePixelRatio]) {
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
      throw new WhimProtocolError('Container geometry contains invalid optional values.');
    }
  }
  if (geometry.x < 0 || geometry.y < 0) {
    throw new WhimProtocolError('Negative container coordinates are not supported for capture.');
  }
  if (
    geometry.width <= 0 ||
    geometry.height <= 0 ||
    geometry.viewportWidth <= 0 ||
    geometry.viewportHeight <= 0
  ) {
    throw new WhimProtocolError('Container and viewport dimensions must be positive.');
  }
  if (geometry.devicePixelRatio !== undefined && geometry.devicePixelRatio <= 0) {
    throw new WhimProtocolError('devicePixelRatio must be positive.');
  }
  if (!Number.isInteger(geometry.width) || !Number.isInteger(geometry.height)) {
    throw new WhimProtocolError('Container width and height must be integers in v0.1.0.');
  }
  const normalized: ContainerGeometry = {
    x: Math.round(geometry.x),
    y: Math.round(geometry.y),
    width: geometry.width,
    height: geometry.height,
    viewportWidth: Math.round(geometry.viewportWidth),
    viewportHeight: Math.round(geometry.viewportHeight),
  };
  if (geometry.scrollX !== undefined) normalized.scrollX = geometry.scrollX;
  if (geometry.scrollY !== undefined) normalized.scrollY = geometry.scrollY;
  if (geometry.devicePixelRatio !== undefined) {
    normalized.devicePixelRatio = geometry.devicePixelRatio;
  }
  return normalized;
}

function sameGeometry(a: ContainerGeometry, b: ContainerGeometry): boolean {
  // prepareCapture() may grow the native view after the initial measurement.
  // That changes the iframe viewport, but must not be mistaken for a target
  // container resize. The captured rectangle and its scale must stay stable.
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    (a.devicePixelRatio ?? 1) === (b.devicePixelRatio ?? 1)
  );
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class CaptureSession {
  private geometry?: ContainerGeometry;
  private audio?: SavedAudio;
  private readonly settleMs: number;
  private readonly captureTimeoutMs: number;
  private readonly offset: { x: number; y: number };

  constructor(private readonly options: CaptureSessionOptions) {
    this.settleMs = options.settleMs ?? DEFAULT_SETTLE_MS;
    this.captureTimeoutMs = options.captureTimeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS;
    if (!Number.isFinite(this.captureTimeoutMs) || this.captureTimeoutMs <= 0) {
      throw new Error('captureTimeoutMs must be positive.');
    }
    this.offset = options.offset ?? { x: 0, y: 0 };
  }

  async initialize(setup: SetupPayload): Promise<ContainerGeometry> {
    if (this.geometry) throw new Error('Capture session is already initialized.');
    const request = this.options.coordinator.request<ReadyPayload>('setup', setup);
    const ready = await this.sendAndWait(request);
    if (!isRecord(ready) || !ready.geometry) {
      throw new WhimProtocolError('The page did not return container geometry.');
    }
    this.geometry = normalizeGeometry(ready.geometry as ContainerGeometry);
    return this.geometry;
  }

  async getAudio(): Promise<SavedAudio | undefined> {
    const request = this.options.coordinator.request<AudioResponsePayload>('audio', {});
    let payload: AudioResponsePayload;
    try {
      payload = await this.sendAndWait(request);
    } catch (error) {
      if (this.options.force && error instanceof WhimPageError && !error.fatal) {
        this.warn(`Audio page error ignored because --force was supplied: ${error.message}`);
        this.audio = undefined;
        return undefined;
      }
      throw error;
    }
    this.audio = await saveAudioPayload(
      payload,
      this.options.audioOutputDir ?? this.options.outputDir,
    );
    return this.audio;
  }

  async captureRange(
    startFrame: number,
    endFrame: number,
    onProgress?: (current: number, total: number) => void,
  ): Promise<CaptureResult> {
    if (!this.geometry) throw new Error('Capture session has not been initialized.');
    if (
      !Number.isSafeInteger(startFrame) ||
      !Number.isSafeInteger(endFrame) ||
      startFrame < 0 ||
      endFrame < startFrame
    ) {
      throw new Error('Invalid capture frame range.');
    }
    await mkdir(this.options.outputDir, { recursive: true });
    const total = endFrame - startFrame + 1;
    const files: string[] = [];
    for (let frame = startFrame; frame <= endFrame; frame += 1) {
      files.push(await this.captureFrame(frame));
      onProgress?.(files.length, total);
    }
    return { files, geometry: this.geometry, audio: this.audio };
  }

  close(): void {
    this.options.coordinator.cancel();
  }

  private warn(message: string): void {
    this.options.onWarning?.(message);
  }

  private captureRect(): CaptureRect {
    if (!this.geometry) throw new Error('Capture session has not been initialized.');
    const rect = {
      x: this.geometry.x + this.offset.x,
      y: this.geometry.y + this.offset.y,
      width: this.geometry.width,
      height: this.geometry.height,
    };
    if (!Object.values(rect).every((value) => Number.isFinite(value))) {
      throw new WhimProtocolError('Capture rectangle contains invalid values.');
    }
    if (rect.x < 0 || rect.y < 0) {
      throw new WhimProtocolError('Negative container coordinates are not supported for capture.');
    }
    return rect;
  }

  private async prepareCapture(rect: CaptureRect, frame: number): Promise<void> {
    const prepare = this.options.backend.prepareCapture;
    if (!prepare) return;
    await withTimeout(
      () => prepare.call(this.options.backend, rect),
      this.captureTimeoutMs,
      () => new WhimCapturePreparationTimeoutError(frame),
    );
  }

  private async sendAndWait<T>(request: RequestHandle<T>): Promise<T> {
    // Prevent an unhandled rejection when backend.send() fails and cancels this request.
    request.response.catch(() => undefined);
    try {
      await this.options.backend.send(request.message);
    } catch (error) {
      this.options.coordinator.cancelRequest(
        request.message.requestId,
        error instanceof Error ? error : new Error(String(error)),
      );
      throw error;
    }
    return await request.response;
  }

  private async captureFrame(frame: number): Promise<string> {
    if (!this.geometry) throw new Error('Capture session has not been initialized.');
    // The first measurement can be larger than the initial native view. Grow
    // the view before rendering so the iframe itself receives the full size.
    await this.prepareCapture(this.captureRect(), frame);
    const request = this.options.coordinator.request<RenderedPayload>('render', { frame });
    let rendered: RenderedPayload;
    try {
      rendered = await this.sendAndWait(request);
    } catch (error) {
      if (!this.options.force || !(error instanceof WhimPageError) || error.fatal) throw error;
      this.warn(`Render page error ignored because --force was supplied: ${error.message}`);
      rendered = { frame };
    }
    if (!isRecord(rendered) || rendered.frame !== frame) {
      throw new WhimProtocolError(`Rendered frame mismatch for frame ${frame}.`);
    }
    if (rendered.geometry) {
      const current = normalizeGeometry(rendered.geometry as ContainerGeometry);
      if (!sameGeometry(this.geometry, current)) {
        throw new WhimProtocolError(`Container geometry changed at frame ${frame}.`);
      }
      // Keep the latest viewport for subsequent measurements. Viewport-only
      // changes are expected when prepareCapture() grows the native view.
      this.geometry = current;
    }
    if (this.settleMs > 0) await sleep(this.settleMs);
    const png = await this.captureWithTimeout(
      this.captureRect(),
      frame,
      request.message.requestId,
    );
    if (png.byteLength === 0) throw new Error(`Captured an empty image for frame ${frame}.`);
    const path = join(this.options.outputDir, frameFileName(frame));
    await writeFile(path, png, { flag: 'wx' });
    return path;
  }

  private async captureWithTimeout(
    rect: CaptureRect,
    frame: number,
    requestId: string,
  ): Promise<Buffer> {
    return withTimeout(
      () => this.options.backend.capture(rect),
      this.captureTimeoutMs,
      () => new WhimCaptureTimeoutError(frame, requestId),
    );
  }
}
