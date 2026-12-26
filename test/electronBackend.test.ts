import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebContents, WebContentsView } from 'electron';
import { ElectronCaptureBackend } from '../src/electron/electronBackend.js';
import { RequestCoordinator } from '../src/electron/request.js';

const ipcMainMock = vi.hoisted(() => ({
  on: vi.fn(),
  removeListener: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: ipcMainMock }));

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const backends: ElectronCaptureBackend[] = [];

afterEach(() => {
  for (const backend of backends.splice(0)) backend.close();
  vi.clearAllMocks();
});

function fixture() {
  let bounds: Bounds = { x: 0, y: 0, width: 1920, height: 1080 };
  const contents = {
    isDestroyed: vi.fn(() => false),
    executeJavaScript: vi.fn(async () => undefined),
  } as unknown as WebContents;
  const view = {
    getBounds: vi.fn(() => ({ ...bounds })),
    setBounds: vi.fn((next: Bounds) => {
      bounds = next;
    }),
  } as unknown as WebContentsView;
  const backend = new ElectronCaptureBackend(
    contents,
    new RequestCoordinator('backend-test'),
    view,
  );
  backends.push(backend);
  return { backend, contents, view };
}

describe('Electron capture view preparation', () => {
  it('grows the view to include the complete container and waits for paint', async () => {
    const { backend, contents, view } = fixture();
    const rect = { x: 1800, y: 1000, width: 320, height: 180 };
    await backend.prepareCapture(rect);
    await backend.prepareCapture(rect);
    expect(view.setBounds).toHaveBeenCalledOnce();
    expect(view.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 2120, height: 1180 });
    expect(contents.executeJavaScript).toHaveBeenCalledOnce();
  });

  it('does not resize a view that already contains the container', async () => {
    const { backend, contents, view } = fixture();
    await backend.prepareCapture({ x: 10, y: 20, width: 320, height: 180 });
    expect(view.setBounds).not.toHaveBeenCalled();
    expect(contents.executeJavaScript).not.toHaveBeenCalled();
  });

  it('rejects negative coordinates instead of capturing a clipped image', async () => {
    const { backend, view } = fixture();
    await expect(
      backend.prepareCapture({ x: -10, y: 20, width: 320, height: 180 }),
    ).rejects.toThrow('Negative container coordinates');
    expect(view.setBounds).not.toHaveBeenCalled();
  });

  it('rejects invalid capture dimensions', async () => {
    const { backend, view } = fixture();
    await expect(
      backend.prepareCapture({ x: 0, y: 0, width: 0, height: 180 }),
    ).rejects.toThrow('dimensions must be positive');
    await expect(
      backend.prepareCapture({ x: 0, y: 0, width: Number.NaN, height: 180 }),
    ).rejects.toThrow('invalid capture dimensions');
    expect(view.setBounds).not.toHaveBeenCalled();
  });

  it('clears the host-ready timeout once the host reports ready', () => {
    vi.useFakeTimers();
    try {
      const { contents } = fixture();
      const onCall = ipcMainMock.on.mock.calls.find(([channel]) => channel === 'whim:host-ready');
      const hostReadyHandler = onCall?.[1] as ((event: { sender: unknown }) => void) | undefined;
      expect(hostReadyHandler).toBeTypeOf('function');
      expect(vi.getTimerCount()).toBe(1);
      hostReadyHandler!({ sender: contents });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
