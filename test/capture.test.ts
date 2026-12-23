import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CaptureSession, type CaptureBackend, type CaptureRect } from '../src/electron/capture.js';
import { RequestCoordinator } from '../src/electron/request.js';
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

class FakeBackend implements CaptureBackend {
  readonly messages: WhimMessage[] = [];
  readonly rects: CaptureRect[] = [];

  constructor(private readonly coordinator: RequestCoordinator) {}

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
        this.coordinator.handleMessage({
          ...base,
          type: 'rendered',
          payload: { frame: (message.payload as { frame: number }).frame },
        });
      }
    });
  }

  async capture(rect: CaptureRect): Promise<Buffer> {
    this.rects.push(rect);
    return Buffer.from('fake png');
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
});
