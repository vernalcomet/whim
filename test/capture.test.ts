import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CaptureSession,
  WhimCapturePreparationTimeoutError,
  WhimCaptureTimeoutError,
  normalizeGeometry,
  type CaptureBackend,
  type CaptureRect,
} from '../src/electron/capture.js';
import { RequestCoordinator, WhimPageError } from '../src/electron/request.js';
import { PAGE_SOURCE, PROTOCOL_VERSION, type WhimMessage } from '../src/shared/protocol.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const geometry = {
  x: 10,
  y: 20,
  width: 320,
  height: 180,
  viewportWidth: 640,
  viewportHeight: 360,
};

interface FakeBehavior {
  renderError?: boolean;
  renderErrorFatal?: boolean;
  renderedGeometry?: typeof geometry;
  prepareCapture?: (rect: CaptureRect) => void | Promise<void>;
  capture?: (rect: CaptureRect) => Promise<Buffer>;
}

class FakeBackend implements CaptureBackend {
  readonly messages: WhimMessage[] = [];
  readonly rects: CaptureRect[] = [];
  readonly preparations: CaptureRect[] = [];

  constructor(
    private readonly coordinator: RequestCoordinator,
    private readonly behavior: FakeBehavior = {},
  ) {}

  async send(message: WhimMessage): Promise<void> {
    this.messages.push(message);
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
        this.coordinator.handleMessage({ ...base, type: 'audio', payload: { hasAudio: false } });
      } else if (message.type === 'render') {
        const frame = (message.payload as { frame: number }).frame;
        if (this.behavior.renderError) {
          this.coordinator.handleMessage({
            ...base,
            type: 'error',
            payload: {
              stage: 'render',
              message: 'page render failed',
              frame,
              fatal: this.behavior.renderErrorFatal === true,
            },
          });
        } else {
          this.coordinator.handleMessage({
            ...base,
            type: 'rendered',
            payload: {
              frame,
              ...(this.behavior.renderedGeometry
                ? { geometry: this.behavior.renderedGeometry }
                : {}),
            },
          });
        }
      }
    });
  }

  async prepareCapture(rect: CaptureRect): Promise<void> {
    this.preparations.push(rect);
    await this.behavior.prepareCapture?.(rect);
  }

  async capture(rect: CaptureRect): Promise<Buffer> {
    this.rects.push(rect);
    return this.behavior.capture?.(rect) ?? Buffer.from('fake png');
  }
}

describe('CaptureSession', () => {
  it('captures an inclusive range using original frame numbers', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-capture-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    const coordinator = new RequestCoordinator('session');
    const backend = new FakeBackend(coordinator);
    const session = new CaptureSession({ coordinator, backend, outputDir, settleMs: 0 });
    await session.initialize({ frameRate: 30, startFrame: 30, endFrame: 32, containerId: 'mainContent' });
    await session.getAudio();
    const result = await session.captureRange(30, 32);
    expect(result.files.map((path) => path.split('/').pop())).toEqual(['0030.png', '0031.png', '0032.png']);
    expect(backend.rects[0]).toEqual({ x: 10, y: 20, width: 320, height: 180 });
    await expect(readFile(result.files[0], 'utf8')).resolves.toBe('fake png');
    session.close();
  });

  it('prepares a larger capture view without treating viewport growth as a container resize', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-capture-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    const coordinator = new RequestCoordinator('session');
    const backend = new FakeBackend(coordinator, {
      renderedGeometry: { ...geometry, viewportHeight: 400 },
    });
    const session = new CaptureSession({ coordinator, backend, outputDir, settleMs: 0 });
    await session.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' });
    await session.captureRange(0, 0);
    expect(backend.preparations).toEqual([{ x: 10, y: 20, width: 320, height: 180 }]);
    expect(backend.rects).toEqual([{ x: 10, y: 20, width: 320, height: 180 }]);
    session.close();
  });

  it('rejects negative container coordinates', () => {
    expect(() => normalizeGeometry({ ...geometry, x: -1 })).toThrow(
      'Negative container coordinates',
    );
    expect(() => normalizeGeometry({ ...geometry, y: -1 })).toThrow(
      'Negative container coordinates',
    );
  });

  it('requires initialization and valid geometry', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-capture-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    const coordinator = new RequestCoordinator('session');
    const backend = new FakeBackend(coordinator);
    const session = new CaptureSession({ coordinator, backend, outputDir, settleMs: 0 });
    await expect(session.captureRange(0, 0)).rejects.toThrow('initialized');
    await session.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' });
    session.close();
  });

  it('allows nonfatal page errors with force but not without it', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-capture-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    const coordinator = new RequestCoordinator('session');
    const backend = new FakeBackend(coordinator, { renderError: true });
    const warnings: string[] = [];
    const session = new CaptureSession({
      coordinator,
      backend,
      outputDir,
      settleMs: 0,
      force: true,
      onWarning: (warning) => warnings.push(warning),
    });
    await session.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' });
    await expect(session.captureRange(0, 0)).resolves.toMatchObject({ files: [join(outputDir, '0000.png')] });
    expect(warnings).toHaveLength(1);
    session.close();

    const strictCoordinator = new RequestCoordinator('strict');
    const strictBackend = new FakeBackend(strictCoordinator, { renderError: true });
    const strict = new CaptureSession({ coordinator: strictCoordinator, backend: strictBackend, outputDir, settleMs: 0 });
    await strict.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' });
    await expect(strict.captureRange(0, 0)).rejects.toBeInstanceOf(WhimPageError);
    strict.close();
  });

  it('does not force fatal page errors or geometry changes', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-capture-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    const coordinator = new RequestCoordinator('session');
    const backend = new FakeBackend(coordinator, {
      renderError: true,
      renderErrorFatal: true,
    });
    const session = new CaptureSession({ coordinator, backend, outputDir, settleMs: 0, force: true });
    await session.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' });
    await expect(session.captureRange(0, 0)).rejects.toBeInstanceOf(WhimPageError);
    session.close();

    const geometryCoordinator = new RequestCoordinator('geometry');
    const geometryBackend = new FakeBackend(geometryCoordinator, {
      renderedGeometry: { ...geometry, x: 11 },
    });
    const geometrySession = new CaptureSession({
      coordinator: geometryCoordinator,
      backend: geometryBackend,
      outputDir,
      settleMs: 0,
    });
    await geometrySession.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' });
    await expect(geometrySession.captureRange(0, 0)).rejects.toThrow('geometry changed');
    geometrySession.close();
  });

  it('does not hide a responsive target resize behind viewport growth', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-capture-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    const coordinator = new RequestCoordinator('responsive');
    const backend = new FakeBackend(coordinator, {
      renderedGeometry: {
        ...geometry,
        width: geometry.width + 1,
        viewportWidth: geometry.viewportWidth + 1,
        viewportHeight: geometry.viewportHeight + 1,
      },
    });
    const session = new CaptureSession({ coordinator, backend, outputDir, settleMs: 0 });
    await session.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' });
    await expect(session.captureRange(0, 0)).rejects.toThrow('geometry changed');
    session.close();
  });

  it('rejects device pixel ratio changes', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-capture-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    const coordinator = new RequestCoordinator('pixel-ratio');
    const backend = new FakeBackend(coordinator, {
      renderedGeometry: { ...geometry, devicePixelRatio: 2 },
    });
    const session = new CaptureSession({ coordinator, backend, outputDir, settleMs: 0 });
    await session.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' });
    await expect(session.captureRange(0, 0)).rejects.toThrow('geometry changed');
    session.close();
  });

  it('times out capture view preparation before rendering', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-capture-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    const coordinator = new RequestCoordinator('preparation-timeout');
    const backend = new FakeBackend(coordinator, {
      prepareCapture: () => new Promise<void>(() => undefined),
    });
    const session = new CaptureSession({
      coordinator,
      backend,
      outputDir,
      settleMs: 0,
      captureTimeoutMs: 5,
    });
    await session.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' });
    await expect(session.captureRange(0, 0)).rejects.toBeInstanceOf(
      WhimCapturePreparationTimeoutError,
    );
    expect(backend.messages.some((message) => message.type === 'render')).toBe(false);
    session.close();
  });

  it('times out capturePage with frame and request context', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-capture-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    const coordinator = new RequestCoordinator('session');
    const backend = new FakeBackend(coordinator, {
      capture: () => new Promise<Buffer>(() => undefined),
    });
    const session = new CaptureSession({
      coordinator,
      backend,
      outputDir,
      settleMs: 0,
      captureTimeoutMs: 5,
    });
    await session.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' });
    await expect(session.captureRange(0, 0)).rejects.toBeInstanceOf(WhimCaptureTimeoutError);
    session.close();
  });

  it('cancels the pending coordinator request when backend.send fails', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-capture-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    const coordinator = new RequestCoordinator('send-fail');
    const backend: CaptureBackend = {
      send: async () => {
        throw new Error('transport closed');
      },
      capture: async () => Buffer.from('fake png'),
    };
    const session = new CaptureSession({ coordinator, backend, outputDir, settleMs: 0 });
    await expect(
      session.initialize({ frameRate: 30, startFrame: 0, endFrame: 0, containerId: 'mainContent' }),
    ).rejects.toThrow('transport closed');
    expect(coordinator.pendingCount).toBe(0);
    session.close();
  });
});
