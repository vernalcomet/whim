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
import { saveAudioPayload, type SavedAudio } from './audio.js';
import { RequestCoordinator, WhimProtocolError } from './request.js';

export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaptureBackend {
  send(message: WhimMessage): void | Promise<void>;
  capture(rect: CaptureRect): Promise<Buffer>;
}

export interface CaptureSessionOptions {
  coordinator: RequestCoordinator;
  backend: CaptureBackend;
  outputDir: string;
  settleMs?: number;
  offset?: { x: number; y: number };
}

export interface CaptureResult {
  files: string[];
  geometry: ContainerGeometry;
  audio?: SavedAudio;
}

const DEFAULT_SETTLE_MS = 20;

function normalizeGeometry(geometry: ContainerGeometry): ContainerGeometry {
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
  if (geometry.width <= 0 || geometry.height <= 0 || geometry.viewportWidth <= 0 || geometry.viewportHeight <= 0) {
    throw new WhimProtocolError('Container and viewport dimensions must be positive.');
  }
  if (!Number.isInteger(geometry.width) || !Number.isInteger(geometry.height)) {
    throw new WhimProtocolError('Container width and height must be integers in v0.1.0.');
  }
  return {
    x: Math.round(geometry.x),
    y: Math.round(geometry.y),
    width: geometry.width,
    height: geometry.height,
    viewportWidth: Math.round(geometry.viewportWidth),
    viewportHeight: Math.round(geometry.viewportHeight),
  };
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function frameFileName(frame: number): string {
  return `${String(frame).padStart(4, '0')}.png`;
}

export class CaptureSession {
  private geometry?: ContainerGeometry;
  private audio?: SavedAudio;
  private readonly settleMs: number;
  private readonly offset: { x: number; y: number };

  constructor(private readonly options: CaptureSessionOptions) {
    this.settleMs = options.settleMs ?? DEFAULT_SETTLE_MS;
    this.offset = options.offset ?? { x: 0, y: 0 };
  }

  async initialize(setup: SetupPayload): Promise<ContainerGeometry> {
    const request = this.options.coordinator.request<ReadyPayload>('setup', setup);
    await this.options.backend.send(request.message);
    const ready = await request.response;
    if (!isRecord(ready) || !ready.geometry) {
      throw new WhimProtocolError('The page did not return container geometry.');
    }
    this.geometry = normalizeGeometry(ready.geometry as ContainerGeometry);
    return this.geometry;
  }

  async getAudio(): Promise<SavedAudio | undefined> {
    const request = this.options.coordinator.request<AudioResponsePayload>('audio', {});
    await this.options.backend.send(request.message);
    this.audio = await saveAudioPayload(await request.response, this.options.outputDir);
    return this.audio;
  }

  async captureRange(startFrame: number, endFrame: number): Promise<CaptureResult> {
    if (!this.geometry) throw new Error('Capture session has not been initialized.');
    if (!Number.isSafeInteger(startFrame) || !Number.isSafeInteger(endFrame) || startFrame < 0 || endFrame < startFrame) {
      throw new Error('Invalid capture frame range.');
    }
    await mkdir(this.options.outputDir, { recursive: true });
    const files: string[] = [];
    for (let frame = startFrame; frame <= endFrame; frame += 1) {
      files.push(await this.captureFrame(frame));
    }
    return { files, geometry: this.geometry, audio: this.audio };
  }

  close(): void {
    this.options.coordinator.cancel();
  }

  private async captureFrame(frame: number): Promise<string> {
    if (!this.geometry) throw new Error('Capture session has not been initialized.');
    const request = this.options.coordinator.request<RenderedPayload>('render', { frame });
    await this.options.backend.send(request.message);
    const rendered = await request.response;
    if (!isRecord(rendered) || rendered.frame !== frame) {
      throw new WhimProtocolError(`Rendered frame mismatch for frame ${frame}.`);
    }
    if (this.settleMs > 0) await sleep(this.settleMs);
    const rect: CaptureRect = {
      x: this.geometry.x + this.offset.x,
      y: this.geometry.y + this.offset.y,
      width: this.geometry.width,
      height: this.geometry.height,
    };
    const png = await this.options.backend.capture(rect);
    if (png.byteLength === 0) throw new Error(`Captured an empty image for frame ${frame}.`);
    const path = join(this.options.outputDir, frameFileName(frame));
    await writeFile(path, png, { flag: 'wx' });
    return path;
  }
}
